# Schedule listing policy — SCH-07.P1

Recorded December 6, 2026. Implementation baseline: `f9f9ec3` (#252 merge).
Source: Member 2's user-forwarded SCH-07.P1 confirmation and the user's explicit
authorization to implement/test the isolated policy. This does not record live
service registration, implemented grants or joint integration acceptance.

## Policy implemented in isolation

`ParticipantScheduleReadPolicy` permits only the assignment's bound worker or
publisher with current assignment-scoped `READ_SCHEDULES`. Membership alone does
not grant permission. Contract's service capability `READ_ASSIGNMENT` is distinct
and never satisfies this check. `ScheduleReadPermissions` defaults to denial;
accepting inputs exist only in synthetic tests. There is no Admin override.

Only `CONTRACT_ACCEPTED` assignments qualify. Cancelled/replaced historical
assignment access and every other lifecycle state are denied. This policy does
not invent additional filtering by individual schedule-row status, mutate a
schedule, establish funding/readiness or approve a mutation race.

`RequestBoundScheduleReadAuthorization` checks inbound identity/delegated proof,
current Auth session and Contract context before lookup and again before result
disclosure. It binds service/account/session and assignment/Contract participants,
state and distinct assignment/accepted-Contract revisions to one request. It
rejects substituted identities, changed binding and mixed-assignment rows.
The real policy checks current `READ_SCHEDULES` at each stage, including empty
results, and rechecks session expiry after permission resolution.

An authorized empty result succeeds as an empty Java collection. Missing
assignments, nonparticipants, missing permission, wrong resource binding and
ineligible assignment states share `SchedulesNotFoundException`, code
`SCHEDULES_NOT_FOUND`, message `Schedules are unavailable.` No reason or existence
detail is included. Assignment-client `ASSIGNMENT_NOT_FOUND` is translated only
at this schedule boundary; its standalone client behavior is unchanged.

## Point-in-time disclosure boundary

Listing revalidates current inputs before returning the result; no cross-request
authorization-decision cache is introduced. The final checks define only a
point-in-time listing boundary. Revocation afterward cannot retract a returned
response. Fresh dependency reads do not provide atomic external authority through
commit, and this policy grants no permission for scheduling mutations.

The existing request-bound adapter is single-use. Its inbound verifier port must
eventually admit/consume a service assertion once and use that immutable admitted
identity for request-local revalidation. Calling the port twice is not evidence
that live replay/admission is implemented. Every outbound dependency request
continues to issue its own fresh service assertion through the existing clients.

## SCH-07.P2 — source-aware error mapping

Follow-up baseline: `c765eab` (#257 merge). Member 2's subsequent user-forwarded
reply proposes exact inbound/outbound error distinctions; the user authorized
continuing with this focused implementation. This records the isolated mapping,
not an enabled inbound verifier, service registration or live route acceptance.

No schedule controller, exception advice or Gateway route is added. The explicit
`ScheduleReadErrorMapper` is tested with a standalone test-only HTTP host. These
are implemented isolated mappings, not responses served by a live schedule route.

| Condition | Intended convention / current boundary |
| --- | --- |
| Missing or unauthorized resource | 404 `SCHEDULES_NOT_FOUND`, `Schedules are unavailable.`, only after successful inbound admission and user-session validation. |
| Authorized empty listing | 200 with empty collection after final disclosure checks; verified in the test-only host. |
| Auth's invalid/revoked user verdict | Existing `AuthorityClientException(SESSION_INVALID)` maps to 401 only after inbound admission. |
| Required Auth or Contract unavailable | `AUTH_UNAVAILABLE` / `CONTRACT_UNAVAILABLE` map to 503 preserving dependency classification. |
| Invalid inbound service proof | Typed `ScheduleReadAdmissionException(SERVICE_AUTH_INVALID)` maps to 401 `SERVICE_AUTH_INVALID`. The future live verifier must establish that failure; unavailable default verification is not relabelled invalid proof. |
| Authenticated inbound service lacks its operation grant | Typed inbound `SERVICE_ACCESS_DENIED` maps to 403; distinct from a participant's missing assignment-scoped `READ_SCHEDULES`, which is concealed 404 after admission/session validation. |
| Operations' outbound service proof/grant rejected | The schedule boundary wraps Auth/Contract `SERVICE_AUTH_INVALID` or `SERVICE_ACCESS_DENIED` with explicit dependency origin; mapper returns 503 `AUTH_UNAVAILABLE` or `CONTRACT_UNAVAILABLE`. Upstream kind stays internal and never becomes `SESSION_INVALID`. |
| Invalid/stale local session context or request-bound adapter misuse | Fails closed internally; precise outward classification remains a mapper gate. It is not fabricated as an authoritative Auth `SESSION_INVALID` response. |

The adapter records request-local validation stage and resets it before each
query/disclosure resolution, so a previous successful check cannot justify a
404 when current inbound/session validation fails. Current disclosure authority
is resolved before concealed checks on returned row assignments. The mapper
does not guess an HTTP response for generic denial, raw service codes without
dependency origin, storage errors or premature not-found exceptions.

Direct Auth/Contract client behavior is unchanged. Only their schedule composition
adds source attribution. Safe internal warnings contain dependency and upstream
enum code only: no credentials, caller proof, upstream body or raw exception.
Typed diagnostics retain the same code for tests/operational handling, but neither
source details nor upstream codes are serialized in the public error body.

Mapped error bodies contain only `code` and a fixed safe `message`, with
`Cache-Control: no-store`. The exact concealed message is agreed; other safe
message wording is an implementation choice pending frontend review. Test-only
empty success also uses no-store. No global exception advice or runtime logger/
credential configuration is changed; production alerting and retry runbooks remain
operational acceptance work.

The current Contract receiver/decoder establishes only immutable accepted
assignments. Its strict decoder still rejects unsupported wire lifecycle values
as `CONTRACT_UNAVAILABLE`; it was not weakened to accept a hypothetical cancelled
wire response. The isolated policy tests supply cancelled/replaced contexts to
verify denial. A future reviewed lifecycle contract must align transport decoding
before live historical-state handling can be claimed verified.

## Evidence and live gates

Tests exercise the real policy with synthetic permission inputs: both participant
roles, assignment/participant mismatches, missing/wrong-scoped permission, lifecycle
denials, concealed missing results, empty success and lost permission even for an
empty response. Request-bound tests cover identity/session/participant/lifecycle/
revision/Contract changes, revoked sessions, dependency failures and disclosure.
Wiring tests assert the unavailable runtime adapter remains installed and no
concrete participant policy or permission provider is automatically registered.
Existing security tests retain denial of business HTTP routes.

Before live integration:

- Members 2/3: verify the implemented mappings jointly, finalize local-context/
  generic/storage-error handling, permission-source semantics and any future
  lifecycle response evolution. An unavailable permission source
  must throw an unavailable outcome rather than return a known-denial false.
- Member 3: implement request-local inbound admission/revalidation and the live
  permission adapter; do not install a request-bound adapter as a singleton.
- Members 2/4 with Member 3: coordinate public-key registration, independent
  receiver grants/audiences and authoritative session/Contract persistence tests.
- Members 1/3/4: review the future HTTP collection/error/no-store contract, BFF
  and Gateway routing only after joint authorization/disclosure tests pass.

No credentials, runtime authorization configuration, business routes, mutations
or other domains are changed by SCH-07.P1. Actual local verification results and
delivery gates are maintained in the primary Member 3 checklist.
