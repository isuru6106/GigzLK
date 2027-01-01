# Default-closed Crew AssignmentTransport client

Baseline: main c890dd0, including Member 2's owner/receiver foundations #419/#421/
#423/#424. This is client integration code and isolated compatibility evidence,
not accepting Crew authority, mounted Contract receiver, provisioning or activation.
No owner service/schema/migration or existing throwing transport is changed.

## Explicit attachment; normal startup remains denied

`createCrewAssignmentTransport` in services/crew-dispatch/src/assignment-transport.ts
returns the original throwing AssignmentTransport unless explicitly enabled.
Enabling requires all of:

- NODE_ENV=test or development (production always rejects).
- CREW_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION.
- CREW_ASSIGNMENT_TRANSPORT_ENABLED=true.
- CREW_ASSIGNMENT_TRANSPORT_PROFILE=LOCAL_REVIEWED_V1.
- A trusted, explicitly supplied CrewAssignmentTransportBinding with exact origin,
  namespace/registration version, RSA private KeyObject, keyId and permitted actions.
- Real assertProvisionedCurrent, requireCurrent and independently enforced aggregate/
  namespace/operation reserve/check/settle ports. No accepting provider is supplied.

`bootstrap(binding?)` forwards the selected client into CrewModule; ordinary
`node dist/main.js` supplies no binding. Flags alone fail startup when enabled,
rather than installing fixture authority or loading a module from an env path.
CrewAssignments still receives the existing default-denying CrewAuthority: this
PR grants no dispatch/prepare/record permission and does not upgrade the existing
read-only reviewed composition into a mutation host. A later separately reviewed
inbound authority attachment remains required for full accepting Crew E2E.

No .env is created/read and no signing keys are supplied in Git. The caller/signing
identity is exactly urn:gigzlk:local:service:crew-dispatch (issuer AND subject), with
Contract audience urn:gigzlk:local:contract. Auth audience/session-check and membership
permissions confer no receiver action. Each request independently requires either
RESOLVE_CREW_OWNER_ASSOCIATION or LOOKUP_CREW_OWNER_ASSOCIATION. The host must verify
registrationVersion, current kid/public-key inventory, action/resource grants,
independent restore epoch/control and receiver provisioning evidence on EVERY check.
Member 2's query audit reports are LOCAL_QUERY_EVIDENCE_ONLY, not activation grants.

HTTPS verifies the server certificate/hostname; no custom verifier, redirect or
TLS-disable option exists. The sole HTTP exception is explicitly configured loopback
NODE_ENV=test fixtures, rechecked on each operation; development/production deny it.
No default Contract origin is invented. Do not attach to an unmounted live receiver.

## Exact receiver wire and errors

POST /internal/v1/contracts/crew/operations/:operationId/resolve sends only the nine
existing AssignmentWork fields and matching UUID Idempotency-Key. It resolves an
already owner-written association; it never creates a shift, association or Contract.
GET /internal/v1/contracts/crew/operations/:operationId has no body/query or key.
Each call uses a fresh 32-hex jti and 30-second RS256 service assertion, exact typ/kid,
and no browser cookies/headers. Async signer output is verified against the configured
RSA key before dispatch. No Application ID/revision or owner-private snapshot is sent.

Strict response: application/json, no-store, no compression/redirect, unique bounded
headers, max 8192 streamed bytes, strict UTF8/duplicate-key/field checks and exact work
echo. gzs1/gza1/gzc1 references must decode/re-encode as canonical 32-byte unpadded
base64url. No numeric conversion/native revision substitution occurs. Outcomes remain
exact CONFIRMED/PENDING/UNKNOWN/REJECTED; only owner evidence can choose them.

Exact receiver error pairs map to fixed client errors:401 SESSION_INVALID,
403 FORBIDDEN, 404 NOT_FOUND (same missing/foreign concealment), 409 CONFLICT.
Service-proof 401/SERVICE_AUTH_INVALID, 403/SERVICE_ACCESS_DENIED, unclassified401,
server 400 rejection of constructed work, malformed/oversized/private error bodies
and dependency/transport failures become 503 ASSIGNMENT_UNAVAILABLE. Only errors
constructed from the trusted receiver response are preserved: arbitrary host-port
exceptions cannot spoof native session invalidity or leak details. No provider
messages, URLs, tokens, keys or raw errors are logged/returned.

The existing Crew coordinator catches transport errors and durably retains UNKNOWN;
this PR does not change that browser/coordinator behavior. Direct client mapping is
not a new browser error or session-authority path. Confirmed history is not funding,
new eligibility or an authorization lease.

## Deadline, capacity and uncertainty

One monotonic overall deadline, at most 3000 ms: reserve+async signing capped 400 ms;
HTTP/DNS/TLS/receiver/body capped 2100 ms and actual remaining budget, reserving up to
500 ms for local settlement (proportionally less for shorter explicit test budgets).
No stage resets the overall horizon. Receiver proof/owner/DB/cleanup sub-budgets and
remaining-budget interoperability must independently be verified by the real host
against Member 2's reviewed provisioning; client timeout does NOT bound remote work.
No new unratified wire deadline header or permission is added.

Capacity is reserved before signing/dispatch. One local slot supplements required
independent aggregate/namespace/operation reservations. Public cancellation/timeout
returns unavailable promptly, but the slot remains retained until signing, socket
close and reservation settlement actually settle. Late signing resolution cannot
send HTTP; late rejection is handled. Settlement is invoked once; a rejection
quarantines the local instance (no implicit release or settlement retry). A stalled
reservation/signing/settlement can intentionally block that slot indefinitely.
Independent providers must support protected reconciliation; process restart alone
cannot release uncertainty or approve old authority.

Checks run before/after waits, before dispatch, after response validation and after
reservation settlement before disclosure. No mutable positive authority is cached
across waits. Observed grant/flag revocation withholds late results. Checks are
point-in-time, not a distributed atomic lease against external owner revocation.

The existing coordinator commits attempted=true/UNKNOWN before transport and uses
lookup on subsequent reconciliation. The client never retries/resends automatically,
returns REJECTED on network loss, or treats 404 as a null/absent success. Preserve
original scope/operation/work and use a fresh proof for lookup; manual submit callers
must obey the same durable coordinator rule. No new persistence/retention policy is
invented here. Owner outcome/rejection fences stay Member 2 responsibilities.

## Verification and remaining acceptance

From repository root, using an OWNED disposable PostgreSQL test database:

    npm --prefix services/crew-dispatch ci --ignore-scripts --no-audit --no-fund
    npm --prefix services/crew-dispatch test
    npm --prefix services/crew-dispatch run typecheck
    npm --prefix services/crew-dispatch run lint
    node --test services/crew-dispatch/test/assignment-transport.cjs

Set CREW_TEST_DATABASE_URL only to the generated disposable loopback fixture URL,
not developer/shared/prod databases. New tests generate throwaway RSA keys and mock
HTTP listeners on ephemeral 127.0.0.1 ports; they clean listeners/sockets on completion.
One compatibility test reads/transpiles the actual #424 CrewReceiver/verifier in
memory, with synthetic replay/authority/provisioning/lookup ports. It writes nothing
under services/contract and installs no owner dependencies. This verifies actual
wire/proof compatibility, not native owner DB provisioning or live authority.
Existing Crew PostgreSQL tests cover durable coordination independently.

Remaining: Member 1 original delegation/history/custody sign-off, Member 2 actual
registration/keys and unmounted receiver/provisioning/owner-fence acceptance, Member 4
independent capacity/restore/settlement providers and joint restricted-role native
recovery tests. Explicit environment authorization is separate from code/tests.
DOMAIN_ATTACHMENT_READY=False, CHAT_REDACTION_RELAY_ENABLED=false, unchanged
005_read_locks.sql, Member 2 receiver mounting/default denial, Admin and nine-role
boundaries remain intact. No real credentials, Supabase, live calls or deployment.

Observed local verification: 40 focused transport checks and 135 full Crew checks
passed (the latter includes actual owned PostgreSQL coordination tests). Build,
typecheck, authored-source lint, CJS syntax and whitespace checks passed. Loopback
listeners and the disposable PostgreSQL cluster were cleaned up. This evidence
uses generated keys and fixture authority; no live Auth/Contract activation claimed.
