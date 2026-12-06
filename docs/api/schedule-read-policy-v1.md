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

## Response conventions and remaining mapping gates

No schedule controller, exception advice or Gateway route is added. The following
describes the agreed intended listing responses and preserved internal kinds,
not responses already served by a live schedule endpoint.

| Condition | Intended convention / current boundary |
| --- | --- |
| Missing or unauthorized resource | Intended HTTP 404, `SCHEDULES_NOT_FOUND`, `Schedules are unavailable.`; one concealed internal exception is implemented. |
| Authorized empty listing | Intended HTTP 200 with empty collection; internal list succeeds after final authorization. |
| Auth's invalid/revoked user verdict | Existing `AuthorityClientException(SESSION_INVALID)` remains unchanged; intended 401. |
| Required Auth or Contract unavailable | Existing `AUTH_UNAVAILABLE` / `CONTRACT_UNAVAILABLE` kinds remain unchanged; intended 503 preserving dependency classification. |
| Invalid inbound service proof / inbound operation grant | Remains a separate inbound verification failure; exact outward code/status and invalid-versus-unavailable treatment need agreement and implementation. Never convert it to `SESSION_INVALID`. |
| Operations' outbound service proof/grant rejected | `SERVICE_AUTH_INVALID` / `SERVICE_ACCESS_DENIED` propagate unchanged from Auth/Contract clients. Do not copy an upstream 401 into a user-session verdict. Public code/status, dependency-source attribution, logging/alerts and retry treatment remain explicit gates. |
| Invalid/stale local session context or request-bound adapter misuse | Fails closed internally; precise outward classification remains a mapper gate. It is not fabricated as an authoritative Auth `SESSION_INVALID` response. |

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

- Members 2/3: agree exact outward mappings above, permission-source semantics
  and any future lifecycle response evolution. An unavailable permission source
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
