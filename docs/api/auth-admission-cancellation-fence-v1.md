# Isolated admission cancellation fence

Owner: Member 2. Reviewers: Members 1/4. Isolated runtime candidate: the private
cancellation route is now registered but remains unavailable under its default
restore authority. No production grant activation or migration deployment.

`AuthAdmissionFenceService.cancel(proof)` resolves independently verified worker
authority to `{binding,grant}`. The binding is
`{callerIssuer,audience,contextBinding,namespaceId,epoch,attemptComponent}`.
Audience is `MARKETPLACE`, separate from service assertion audience. Current
local cancellation permission is checked inside the transaction after control
lock acquisition. It must not depend on deleted user credentials or make network
calls under locks. Default resolution and permission ports deny.

The grant snapshot explicitly carries `workerIssuer`, `workerSubject`, separate
`serviceAudience`, `grantIssuer`, `grantId`, `grantVersion`, `action: CANCEL_LOGIN`,
`issuedAtMs` and `expiresAtMs`. These are internal candidate evidence fields,
not an accepted wire proof or registration. Both binding and grant are copied
field-by-field and frozen before transaction waits. The under-lock authority
receives these exact request-local values; it must validate current local grant
identity/version, issuer/worker/audience/action/resource binding, freshness and
independent revocation. Snapshot validation alone does not establish authority.
There is no shared mutable current-request/grant field. Grant evidence is not
echoed in cancellation results or added to the durable denial scope. Revoking
one grant does not remove the fence or revoke another grant for the same scope.

The retained fence is unique by namespace/component, including across callers.
Its immutable row binds caller, application audience, context and the exact
namespace/epoch pair via a composite restrictive FK. A different binding cannot
reuse or overwrite it. No expiry, release or cleanup is enabled. UPDATE, DELETE
and TRUNCATE are rejected; linked namespace deletion/epoch changes are restricted.
This is database evidence, not independently protected restore authority.

Cancellation holds the existing control lock and reuses the existing admission
cancellation writer. It inserts the fence and, when present, cancels the original
reservation/attempt and revokes its associated session in the same transaction.
It works when no reservation exists and after the ordinary recovery deadline.
Ordinary `cancel` keeps its existing deadline. Namespace epoch must match the
resolved original scope; separately authorized recovery may target retained old
namespaces rather than pretending they belong to the current epoch.

A reservation-insert trigger takes the same control lock and rejects a fenced
namespace/component. Therefore a delayed reservation cannot appear after a
confirmed fence. If consumption won first, cancellation follows its persisted
association; if cancellation won, delayed consumption/verification is denied.
The guarantee requires this migration and compatible database/writer deployment;
it does not extend to unfenced restored copies or arbitrary privileged repairs.

Confirmed result echoes the resolved scope plus `status: AUTH_ADMISSION_CANCELLED`.
It confirms an admission fence and cancellation/revocation of any associated
attempt/session, not BFF disabling, browser delivery or account-wide logout.
No attempt ID, credential, admission authorization or verification claim is
reconstructed. An absent namespace, wrong binding or inconsistent association
does not produce confirmation. Denied current authority is Forbidden; unavailable
authority/capacity/storage or uncertain commit is AUTH_UNAVAILABLE. Preserve the
original scope and retry only its separately authorized cancellation; no new
component, admission consumption or password verification is permitted.

Per-caller/global fence limits must be supplied explicitly; no production values
are selected. Limits are checked under the control lock for new rows. A matching
existing fence can be reconfirmed at capacity after current permission checks.
Exhaustion denies new fence creation and leaves work unresolved; it is not proof
of cancellation. Capacity/reserved headroom, timeouts, worker grant issuer/proof/
freshness/revocation, reference wire schemas and protected restore remain gates.

Local evidence: 822 unit tests, 82 HTTP tests and 50 disposable PostgreSQL groups.
New groups cover cancellation before reservation and both reservation/consumption
commit orders, delayed verification, duplicate/changed bindings, post-deadline
history, atomic rollback, stale grants after observed waits, lost acknowledgement,
configured exhaustion and retained/FK constraints. A synthetic local grant
registry additionally exercises two distinct grants for the SAME worker and
resource through one shared service/authority instance. Both requests wait on
database locks; revoking grant A denies A while grant B can reconfirm the same
existing fence. This verifies request isolation and current revocation checks,
not a production registry, cryptographic admission or universal revocation-race
guarantee. Authority/budgets and registry are synthetic.

## Focused runtime follow-up: cancellation only

This increment implements just `POST /internal/v1/auth/login/admissions/cancel`.
The other seven proposed namespace/reservation/consumption/login/reference
transports remain unimplemented. Existing session check and its grants are
unchanged. Reviewed BFF source: #270/#275 and the admission-fence recovery ports
in `origin/feat/member1-admission-fence-recovery`; no Member 1 app files changed.

Implementation: `services/auth/src/recovery-runtime/`. Public assertion keys are
validated using existing RS256 issuer/subject/audience/key-ownership rules. Exact
operation registration is restricted to this POST path, `CANCEL_LOGIN`,
`EXACT_ADMISSION`, `INDEPENDENT_WORKER`. Unknown/duplicate/ambiguous entries,
application audiences used as service audiences and existing configured
Operations/BFF service identities are rejected. Existing Operations permissions
do not authorize the new route. Every request uses a fresh assertion; durable
replay admission occurs once before grant lookup. Revalidation after waits checks
the admitted assertion's timing; it does not consume its replay ID again.

`AUTH_RECOVERY_REGISTRATIONS_FILE` is a **new candidate configuration name**.
Omitted means disabled. A supplied JSON file must contain exactly:

```typescript
{
  restoreEpoch: string; // canonical lowercase UUID, independently approved
  registrations: Array<{
    issuer: string; subject: string; audience: string; grantIssuer: string;
    method: 'POST'; path: '/internal/v1/auth/login/admissions/cancel';
    action: 'CANCEL_LOGIN'; scope: 'EXACT_ADMISSION';
    delegation: 'INDEPENDENT_WORKER';
    keys: Array<{ kid: string; pem: string }>; // public RSA PEM only
  }>;
  budgets: {
    bodyBytes: number; overallMs: number; maxWaitMs: number;
    transactionMs: number; statementMs: number; lockMs: number;
    maxInFlight: number; maxGrantAgeMs: number;
    fenceGlobal: number; fencePerCaller: number;
  };
}
```

There are no new production defaults or supplied production identities/keys.
Manifest maximums (review candidates): 128 KiB, 16 registrations, 4 keys each,
8192-character PEMs, metadata 1–255 characters; existing key parser requires RSA
2048+ and bounded canonical kid. Key rotation is explicit manifest replacement:
review old/new public keys during overlap, then remove old kid after outstanding
proof validity; no remote-key fallback or automatic refresh is added. Cross-system
key ownership/rotation and deployment approval remain Member 4 review items.

The registry table `AuthRecoveryWorkerGrant` binds grant ID/version to worker
issuer/subject, receiving service audience, grant issuer, exact original scope,
restore epoch and issued/expiry/revocation timestamps. The cancellation action is
fixed by this registry/transport, not caller-selected. No provisioning/enable
endpoint, automatic seed or user-token delegation exists. Independently approved
operator provisioning and issuer policy are prerequisites; identifiers alone do
not grant access. Identity is immutable; revocation is one-way and history is
retained. The proposed runtime grant-table privileges are SELECT plus column-only
UPDATE(id), needed for the existing FOR UPDATE lock. The non-owner runtime role
must NOT receive UPDATE(revokedAt), other column updates, INSERT, DELETE, TRUNCATE,
table ownership or trigger-alter privileges. The immutable-history trigger
rejects ID edits, including no-op updates. A separate admin revoker receives
SELECT plus UPDATE(revokedAt), with one-way revocation enforced by that trigger.
Provisioning remains a separately reviewed operator function, not a runtime API.
PostgreSQL's [SELECT locking requirements](https://www.postgresql.org/docs/17/sql-select.html)
require UPDATE privilege on at least one column; SELECT-only is insufficient.
This is a tested deployment proposal, not approval or activation of production roles.

### Private wire, not a browser contract

Content-Type is application/json with optional charset=utf-8. Exact request:

```typescript
{
  grantId: string; // lowercase canonical UUID
  grantVersion: number; // integer 1..2147483647
  reference: {
    callerIssuer: string; audience: 'MARKETPLACE'; contextBinding: string;
    namespaceId: string; epoch: string; attemptComponent: string;
  };
}
```

All UUID fields are 36-character lowercase canonical values. Caller/context
strings are 1–255 characters, without surrounding whitespace/control characters.
Strict UTF-8 JSON rejects duplicate keys, comments, trailing commas, unknown
fields, tokens/passwords and invalid types. The raw HTTP ceiling is 4096 bytes;
the configured body budget may be smaller. Authorization is exactly one Bearer
service assertion using the existing assertion format/size/timing policy. No
grant evidence, authorization token, verification claim or password goes in URLs.

Confirmed HTTP 200 is the six original reference fields plus
`status: AUTH_ADMISSION_CANCELLED`; it does not echo grantId/version or worker
proof. This matches Member 1's domain AdmissionCancellationScope/AdmissionCancellation
after server-side parsing. [Synthetic request fixture](../../services/auth/test/fixtures/recovery-cancel-v1.json).
It carries no Date fields. Future/private timestamp parsing is strict
`YYYY-MM-DDTHH:mm:ss.SSSZ`, round-trip validated; internal registry dates use that
precision. JWT iat/exp remain seconds. No browser date/proof mapping is approved.

| Status | Safe code | Interpretation |
| --- | --- | --- |
| 400 | INVALID_RECOVERY_REQUEST | Invalid bounded wire; no credential echo |
| 401 | SERVICE_AUTH_INVALID | Invalid/expired/replayed service assertion, not an invalid user session |
| 403 | RECOVERY_ACCESS_DENIED | Missing, expired, stale, revoked, wrong-identity/version/resource grant |
| 404 | NOT_FOUND | Wrong method/path/query alias; no operation dispatch |
| 503 | AUTH_UNAVAILABLE | Disabled, unapproved restore, capacity, dependency, timeout or uncertain commit |

Controller failures carry `{code,outcome:'UNCONFIRMED'}`; existing outer Auth
404 handling may also supply its fixed message. None of these errors confirms
cancellation or authorizes replacement. Responses are no-store with no internal
diagnostics. A repeated confirmed cancellation still requires a fresh assertion
and current grant. A revoked grant cannot recover a previous success; another
independently valid grant for the same scope may reconfirm it. Changed binding
does not inherit the fence/grant. No credential response is stored or replayed.

### Ordering and budgets

Auth owns service admission, grant freshness/revocation and cancellation state.
Resolve/read grant evidence before mutation, then copy/freeze it per request.
The current check rereads exact ID/version/identity/scope/restore epoch and uses
PostgreSQL time for issued/expiry/max-age. Missing/unavailable data denies.
Mutation ordering remains control first; then current grant row FOR UPDATE;
then existing fence/reservation/attempt/session ordering. The new internal
administrative `RecoveryGrantStore.revoke` also takes control first. Therefore:
if cancellation owns control first, it may finish before revocation; if revocation
commits first, cancellation is denied. This is **local serialization**, not
immediate revocation of a response or atomic coordination with another service.
Time-based grant validity is evaluated at that under-lock authorization statement;
row locks do not stop wall-clock expiry afterward. Member 4 must explicitly accept
that boundary or require a stronger reviewed final-statement/lease mechanism.
No physical-COMMIT expiry guarantee is claimed and production acceptance stays gated.
Issuance, acknowledgement, reconciliation and cleanup locks are not reordered.

Explicit positive budgets satisfy lockMs < statementMs < transactionMs and
overallMs >= 2000 + 2*(maxWaitMs + transactionMs): durable replay uses the existing
2-second DB budget, followed by bounded grant-read and mutation transactions.
Prisma transaction/connection-acquisition limits and SET LOCAL statement/lock
timeouts apply. `maxInFlight` (maximum 64) is per process, not a cluster-wide limit;
retained fence per-caller/global caps remain atomic under control. Grant max age
and all numeric budgets need production evidence. Rehearsal values such as
15s overall / 3s transaction / 1s statement / 0.5s lock are **synthetic**, not
approved defaults. Overall processing time starts after bounded body receipt;
Gateway/TLS/body-ingress/socket limits remain Member 4 deployment work.

No business retries or backoff are installed. Timeout returns unavailable and
retains the in-flight slot until underlying work settles, including a replay
operation that outlives its separate 2-second response deadline. Resolution or
rejection frees its slot once, without continuing the timed-out request. A late database commit
is uncertain, not rollback. The original reference remains authoritative. These
limits do not guarantee physical COMMIT before a deadline. At exhaustion, keep
unresolved records; no cleanup or new operation is allowed as recovery.

### Activation and restore checklist

- Member 2: deploy/review both fence and worker-grant migrations, trigger/FK
  state and every affected writer. Retain schema/evidence on rollback.
- Member 4 with Member 2: approve actual issuer/subject/service audience,
  grant-issuer/provisioning authority, public keys/rotation, exact resource scopes,
  runtime/admin DB roles and measured budgets/headroom. No grants are seeded here.
- Members 1/2/4: review the candidate wire and BFF claim/disable/reconciliation
  mapping and joint negative tests. Context/payload authority for login remains
  unresolved and is not authorized by a cancellation grant.
- Independent restore owner (Member 4 with Members 1/2): implement a reviewed
  `RecoveryRestoreAuthority.assertCurrent` local gate. Its production implementation
  currently always denies. A manifest/DB epoch or caller boolean cannot enable it.
  `/health/recovery` stays 503 unless this gate and required schema/trigger/control
  checks pass; ordinary Auth liveness/readiness semantics are unchanged.
  The supported recovery connection mode is `session_replication_role=origin`;
  readiness requires the fence trigger in O (origin/local) or A (always) mode.
  Replica-only R and disabled D are rejected. Trigger enabled-state meanings are
  defined by [PostgreSQL pg_trigger](https://www.postgresql.org/docs/17/catalog-pg-trigger.html).
- Safe disable: deny the protected gate; reject new admissions and recheck after
  waits. In-flight outcomes remain uncertain if disable occurs after the final
  check; retain intent and reconcile the original scope. Approval must settle
  quiescing and external-fence/commit coordination rather than claiming it exists.
- Restore: externally fence pre-restore grants/workers, advance independently
  protected authority and deny stale epochs. **The new path does not revoke all
  restored user sessions/BFF contexts.** Keep Auth/BFF delivery unavailable at
  deployment boundaries until those references and credentials are independently
  fenced. Existing session-check behavior is not silently changed by this PR.
- Rollback: disable the candidate path, preserve grant/fence/replay evidence and
  schema; never reset identities, remove restrictive FKs or revive revoked grants.

Tests use real PostgreSQL/HTTP/RSA/replay and synthetic registrations, operator
authority and external epoch gates. The synthetic gate is not an implemented
production restore system. Remaining milestones: reviewed grant provisioning/
restore authority and budgets; remaining admission/reference transports; then
payload/context proof plus real BFF custody/browser delivery. No session retirement.

Runtime follow-up local checks: 865 unit tests, 86 HTTP tests, 58 disposable
PostgreSQL groups. New coverage includes default-disabled startup/HTTP, manifest
and wire rejection, independent local grants without user tokens, real assertion
replay, stale/expired/revoked scope, both post-check revocation orders, bounded
lock waits, uncertain commits, actual HTTP projection and protected epoch changes
during observed waits. Fake-clock tests cover overall timeout and concurrency
retention while underlying work settles, including maxInFlight=1 after both
successful and failed late replay settlement. Non-owner runtime/admin roles are
created only in the disposable test cluster: SELECT-only reproduces the lock
failure; UPDATE(id) permits actual store locking, while runtime revocation,
identity mutation, provisioning, deletion/truncation and trigger disabling are
denied. Only the admin role revokes, and neither role can reactivate a revoked
grant. Existing control-first revocation order is retained. No production
activation was performed.

Readiness follow-up verifies actual O/A/R/D trigger configurations and rejects
a replica-mode connection, restoring the original mode in the disposable DB.
