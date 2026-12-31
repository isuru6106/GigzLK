# Marketplace shift source and gzs1 persistence

Base: `origin/main 22a18c5`, including #419. The requester confirmed Member 1/4
co-signed `1b3f02d0bba38ac4adc84a2d10e72c6d990beaa1` for policy/design only.
No active migration promotion, registration, provisioning, receiver/transport
attachment or activation approval exists. This increment is unmounted and denies
without explicit independently reviewed owner ports and protected authority.

## Explicit additive migration, not normal startup

New [001_shift_source.sql](../../services/marketplace/shift-migrations/001_shift_source.sql)
and [applyShiftSourceMigrations](../../services/marketplace/src/shift-migrations.ts)
provide a separately invoked owner migration/ledger. Existing seven Marketplace
migrations, checksums, normal `migrationPlan`/migrate/readiness and proposal SQL
are untouched. The new runner first validates the complete base schema under
the existing schema advisory lock, then applies its own transactional migration
and canonical checksum ledger. Repeated application is idempotent; incompatible
tables, mismatched history or failure roll back. No CLI/startup hook calls it.
Promotion into normal rollout still needs separate owner/Member 4 review.

The additive tables preserve shift identity -> local Job FK, immutable versions
and exact private `GIGZLK_CREW_SHIFT_OWNER_V1` snapshot, a strictly advancing current
reference, and immutable original owner operations. Tokens use exactly 32 random
bytes, canonical unpadded base64url and `gzs1.`; SQL uniqueness/canonical-bit checks
and snapshot/Job/epoch triggers reject changed provenance. Numeric native versions
remain separate integers. No `gza1`/`gzc1` issuance, Contract association or Crew
operation decision/rejection journal is installed by this shift-only increment.

`marketplace_shift_control` starts **disabled**, with no epoch, zero retained
operation capacity and no grants. It is local negative/admission state, not an
independently protected restore authority. Enabling it alone authorizes nothing.
No cleanup, TTL, backfill, existing Job mutation or automatic epoch adoption.

## Exact owner exports and trust boundary

[MarketplaceShiftSource](../../services/marketplace/src/shift-source.ts) supplies:

- `issue(proof,{operationId,shiftId,jobId,expectedNativeRevision,expectedJobRevision},signal?)`:
  initial expected native revision zero; later versions require exact current
  revision, same Job/current epoch, current Publisher/delegation and Job OPEN.
- `read(proof,{shiftId,jobId,nativeRevision,jobRevision,shiftRevision,ownerEpoch},signal?)`:
  verifies the exact original reference against current pointer, owner, native
  Job revision and independent current epoch; returns only the same six metadata
  fields. The internal reference is not a new HTTP body/query: a future reviewed
  receiver must derive expected provenance from its verified original authority.
- `newShiftRevision` / `validShiftRevision`: random generation and strict syntax
  only. Possession or successful parsing never establishes authority.

Both operations default to `DeniedShiftAuthority`. A reviewed host must supply
`ShiftAuthority.admit` that independently authenticates registered caller/current
session/delegation and exact original operation/resource. It returns pinned
grant ID/version, full issuer/subject/audience/scope, actor/Publisher, protected
owner epoch, expiry and explicit WRITE/READ_CURRENT/READ_HISTORY permissions.
Unknown/missing registrations deny; there is no built-in accepting registry.
These permission labels are internal host stages, not installed service grants.

`requireCurrent(phase,evidence)` receives an immutable request/grant snapshot and
must synchronously validate current independent grants/revocation/restore and the
owner-supported settlement fence. No network calls, asynchronous positive result,
profile fact, copied epoch or mutable current-request slot is authority. Missing
real fencing keeps accepting writes denied; the tests' local control is a fixture.

Write ordering is local control -> native Job row lock -> shift/version/operation.
Job ownership/version stays locked through COMMIT. DB clock validation occurs
after waiting for control/Job locks and again before COMMIT; the request horizon
is monotonic, at most 3000 ms. Source permits (maximum four unsettled owner calls,
not a new Crew transport quota) stay occupied until underlying work settles after
timeout. Pool acquisition must also be bounded by reviewed host configuration;
SQL lock timeout is 150 ms and per-statement ceiling at most 850 ms/remaining time.
These ceilings do not claim the full #419 staged transport budget is implemented.

Original identity is `(issuer,subject,audience,callerScope,operationId)`. All
immutable command/actor/Publisher/epoch fields must match on duplicate; changed
binding conflicts. Original writer grant ID/version references are retained as
immutable audit evidence, not credentials or a positive authorization lease;
fresh recovery authority does not overwrite them. An identical duplicate reuses the committed token only with
explicit current READ_HISTORY permission; WRITE alone is insufficient. New work
reserves retained operation capacity atomically; exhaustion denies without
removing history and still permits authorized original-outcome recovery.

Pre-COMMIT failures roll back. Submitted/lost-ACK COMMIT is uncertain: discard the
connection, return unavailable and recover only the original owner operation.
No automatic transaction retry or token replacement. Current disclosure is checked
again after connection cleanup; withdrawal withholds success without claiming a
confirmed commit rolled back. Historical token recovery does not establish fresh
dispatch eligibility; stale current references conflict rather than advancing.

Errors: malformed input 400 INVALID_REQUEST, coarse permission 403 FORBIDDEN,
missing/foreign shift or Job 404 NOT_FOUND, authorized stale/changed binding 409
CONFLICT, and authority/control/SQL/capacity/timeout/commit uncertainty 503
DOMAIN_UNAVAILABLE. Dependency service-proof failure never becomes invalid user
credentials. No raw SQL/provider errors or private snapshot/Publisher IDs return.

## Privileges, evidence and pending rollout

No GRANT is added to normal role/default packets. The read-only lookup needs
SELECT of control `(id,enabled,owner_epoch)` (including the predicate column), current `(shift_id,native_revision)`,
version `(shift_id,job_id,publisher_id,native_revision,job_revision,owner_epoch,
shift_revision_token)` and Job `(id,publisher_id,revision)`. It cannot read private
snapshot, write or obtain Job row locks. The added version provenance columns
are an explicit refinement for the final Member 4 provisioning review.

A separate writer needs exact immutable INSERT columns, required owner SELECT,
UPDATE of the current pointer and retained-operation counter only. PostgreSQL
`FOR SHARE` on Job also needs UPDATE on at least one Job column; the disposable
writer fixture grants UPDATE(revision) explicitly. That is a real mutation
privilege, not a lock-only grant, and is **not approved deployment provisioning**.
Member 4 must review the final writer role/owner-lock strategy before activation;
no blanket UPDATE, new SECURITY DEFINER bridge or nine-role change is introduced.

Tests cover token format/randomness, default denial, separate additive migration
safety/idempotence/checksums, owner provenance, duplicate/conflict and native
revision evolution, actual Job lock-wait revocation, immutable snapshots/history,
lost COMMIT ACK, post-cleanup denial, capacity/recovery, stale/foreign epochs,
retained timeout capacity, and actual separate lookup/writer LOGINs with privilege
denials. Native SQL/control are real; registration/native-session/delegation and
independent restore/fence ports remain explicit synthetic owner fixtures. This
does not prove cross-service revocation, protected restore or browser delivery.

Future rollout needs concrete registered caller/grant/keys, measured budgets,
protected fence/restore protocol, least-privilege review and native joint failure
evidence before separately authorized SQL promotion/receiver attachment. No
Marketplace shift GET receiver is mounted here. Crew `AssignmentTransport.submit`
and `lookup` remain throwing; `DOMAIN_ATTACHMENT_READY=False`,
`CHAT_REDACTION_RELAY_ENABLED=false`, Learning `005_read_locks.sql`, Admin,
production defaults and other members' workstreams are untouched. No deployment.

Local verification: **133 Marketplace unit/HTTP/PostgreSQL checks**, including
**16 shift-source checks**, and **9 runtime/default-deny checks** passed. Build,
no-emit typecheck, scoped native source lint, CJS syntax, documentation targets
and git diff --check passed. The final restricted lookup grant includes control
predicate column `id`; no snapshot or mutation privilege was added to lookup.
Owned disposable containers, schemas and roles were removed after each run.
No frontend/Auth/Contract full suite was rerun: those implementations are unchanged.
Hosted CI belongs to the published PR revision and is reported separately.
