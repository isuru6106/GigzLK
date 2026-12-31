# Worker/Publisher dashboard records: Member 1 + Member 2 v1

Status: **MEMBER_2_READ_OWN_JOBS_DESIGN_RATIFIED; MEMBER_1_CO_SIGN_PENDING**.
Baseline: `origin/main 51ff71a`, including #387/#389/#393/#394/#395 and #412.
This update is documentation only: it reconciles implemented mappings and records
Member 2's accepting-policy requirements. It neither installs an accepting
provider nor records joint ratification, deployed grants or activation approval.
Application/Offer accepting policies and Contract dashboard attachment are not
ratified by the scoped READ_OWN_JOBS decision below.

## Authority and source boundaries

`GIGZLK_MARKETPLACE_PROFILE_FACTS_V1` supplies ACTIVE profile `kind`/`revision`
only. It grants no resource/action/disclosure permission or revocation lease.
[`dashboardGate`](../../apps/marketplace/lib/session-ui.ts) returns
`profile-verified`, not permission to load records. The existing
[`UserDashboard`](../../apps/marketplace/components/user-dashboard.tsx) now exposes
explicit authenticated record reads independently of profile metadata. It does
not claim an empty account when authority is unavailable. The optional accepting
dashboard authority is absent by default; Admin/MFA and Contract panels stay locked.

Each read requires current server-side custody, verified native Auth session,
Marketplace audience, exact action permission and persisted resource ownership.
The server selects account/session identity; no actor/account/role/MFA query,
browser header, URL workspace or profile fact establishes it. Withdrawn profiles
do not automatically erase participant history or cancel independently granted
read permission. No new global role or MFA model is proposed.

Sources: [native controller](../../services/marketplace/src/marketplace-http.module.ts),
[Job/Application SQL](../../services/marketplace/src/marketplace.ts),
[Offers SQL](../../services/marketplace/src/offers.ts),
[access verifier](../../services/marketplace/src/marketplace-access.ts),
[current-session/policy composition](../../services/marketplace/src/reviewed-runtime-composition.ts).

## Read mappings and per-action authorization

All paths are GET. Browser paths in the table start with `/api/v1`; native paths
are appended to `/internal/v1/marketplace` unless stated otherwise. The six
Job/Application/Offer mappings below are implemented in the catch-all BFF and
dashboard UI, with strict DTO projection and deny-by-default optional authority.
See [Member 1's implementation record](member1-dashboard-real-records-wiring-v1.md)
and the [actual authority port](../../apps/marketplace/server/upstreams/dashboard-records.ts).
Implemented routes are not accepting grant registration or a generic native proxy.

| Record / browser path | Actual native path | Independent permission and persisted scope | Dashboard status |
| --- | --- | --- | --- |
| Publisher jobs: `/api/v1/publisher/jobs` | `/publisher/jobs` | `READ_OWN_JOBS`; `publisher_id = verified account` | Native/BFF/UI implemented; accepting provider pending |
| Worker applications: `/api/v1/applications/me` | `/applications/me` | `READ_APPLICATIONS`; `applicant_id = verified account` | Native/BFF/UI implemented; accepting policy/provider pending |
| Publisher applications: `/api/v1/jobs/:jobId/applications` | `/jobs/:jobId/applications` | `READ_APPLICATIONS`; exact job's `publisher_id = verified account` | Ownership/empty-page/error fixes implemented (#393); accepting policy/provider pending |
| Participant application: `/api/v1/applications/:applicationId` | `/applications/:applicationId` | `READ_APPLICATIONS`; bound applicant OR publisher of its persisted job | Native/BFF/UI implemented; accepting policy/provider pending |
| Account offers: `/api/v1/offers` and `/api/v1/offers/:offerId` | `/offers` and `/offers/:offerId` | `READ_APPLICATIONS`; persisted `worker_id` OR `publisher_id = verified account` | Native/BFF/UI and detail normalization (#394) implemented; accepting policy/provider pending |
| Exact assignment: existing `/api/v1/contracts/assignments/:assignmentId` | `/internal/v1/contracts/assignments/:assignmentId` | Separate `READ_ASSIGNMENT` service capability **plus** independently verified participant/resource/disclosure authority | **DENIED** for dashboard activation; projection exists, accepting participant binding is not established |
| Worker-owned Jobs; participant Contract list/history | No corresponding owner-list endpoint | Discovery is not ownership; service lookup is not delegated disclosure | **DENIED / OUT_OF_SCOPE** |

The offer list combines both participant positions for an account. Label it
"Offers for this account"; do not infer worker/publisher position from the selected
workspace. A workspace-specific offer partition requires a separately reviewed
server-owned binding, not browser filtering of exposed party IDs.

Read permission never authorizes actions. Native writes separately use
`PUBLISH_JOB` (publish/edit/close), `SUBMIT_APPLICATION` (apply/accept offer),
`WITHDRAW_APPLICATION` (withdraw/decline offer), and `REVIEW_APPLICATIONS`
(review/create offer), plus their existing owner, lifecycle and expected-revision
checks. **All write controls are OUT_OF_SCOPE** for this read-only dashboard
increment. No Admin, MFA, Payment, schedule, Crew, Learning, notification or
cross-account directory permission is inherited.

## Implemented browser-safe DTOs and denied assignment projection

These allowlists use existing native fields only; they are not new database
records. The Job/Application/Offer types and exact parsers/projections are
implemented in [dashboard-records.ts](../../apps/marketplace/lib/dashboard-records.ts).
`JobRecord` has the existing [`JobView`](../../packages/bff/service-contracts.ts)
shape. `AssignmentRecord` matches `AssignmentView`, but remains denied for dashboard
attachment; it is not an implemented dashboard record type.

```ts
type Page<T> = { items: T[]; nextCursor: string | null };
type JobRecord = {
  id: string; title: string; description: string; budgetMinor: number;
  state: "OPEN" | "CLOSED"; revision: number; publishedAt: string;
};
type ApplicationRecord = {
  id: string; jobId: string; jobRevision: number; revision: number;
  state: "SUBMITTED" | "SHORTLISTED" | "REJECTED" | "WITHDRAWN" | "ACCEPTED";
  submittedAt: string;
};
type OfferRecord = {
  id: string; jobId: string; applicationId: string;
  jobRevision: number; applicationRevision: number; revision: number;
  state: "PENDING" | "ACCEPTED" | "DECLINED";
  grossMinor: string; currency: "LKR";
  expiresAt: string; acceptedAt: string | null; expired: boolean;
};
type AssignmentRecord = {
  assignmentId: string; contractId: string; state: "CONTRACT_ACCEPTED";
  revision: number; acceptedContractRevision: number;
};
```

List success is exactly `200 Page<Record>`; detail success is exactly `200 Record`.
IDs/cursors are canonical lowercase UUIDs; revisions are integers 1..2147483647.
Dates serialize as valid UTC ISO instants with millisecond precision. Job title
is bounded at 120 characters, description at 4000; `budgetMinor` is an integer
1..2147483647 with **no inferred currency or earnings claim**. Offer `grossMinor`
is the native decimal string 1..2147483647, not a float; `acceptedAt` is non-null
iff ACCEPTED. `expired` is the native observation for a PENDING offer whose expiry
has passed, not a new EXPIRED lifecycle or permission to act.

Existing parsers/projections reject unknown/duplicate browser fields, malformed
values or mismatched resource echoes. An accepting host must preserve those checks.
Native responses may
contain extra owner fields: verify the captured self/participant/job association
server-side **before** projecting them away. Never serialize publisher/applicant/
worker account IDs, request IDs, application messages, offer terms, credentials,
email/name, role/MFA claims or raw Contract terms in these minimal records.
Do not invent joined job titles, counters, balances, placeholder rows or an
assignment ID from an accepted application/offer. Contract acceptance does not
establish funding, work completion or operational readiness.

## Pagination, lifecycle and disclosure

- Existing native owner lists accept only `after?` and `limit?`: default 20,
  range 1..100, maximum page 100; fetch limit+1, order by UUID `id ASC`, and use
  `id > after`. `nextCursor` is the last returned ID only when another row exists.
  Implemented browser mappings use those same bounds, reject repeated/unknown keys,
  and accept no `sort`, status, account or metadata filter. Discovery sorts are
  a separate contract, not owner-list capabilities. Pagination is not a snapshot
  or an authoritative total; ownership is enforced again on every request.
- Owned jobs include OPEN and CLOSED. Existing discovery list/detail only show
  OPEN jobs and cannot substitute for a closed owner-job detail endpoint.
  Applications include every listed state, including withdrawn/rejected/accepted
  records and records for a now-closed job, while current read authority remains
  valid. Offers include pending/accepted/declined and observed expiry; expiration
  does not delete history. These describe current SQL, not permission to extend
  historical access to replacement/cancelled assignments or Admin.
- Only an independently authorized successful page may show "no records".
  `ApplicationManagement.listForJob` now proves persisted job ownership even for
  an empty page and conceals foreign/missing jobs equally (#393). This backend
  fix is complete; it does not provision the independent BFF accepting policy.
- Preserve same-origin credentials, no-store request/response, redirect rejection,
  strict UTF-8/JSON, abort/generation fencing and the implemented 5000ms overall dashboard
  read deadline. The existing internal transport caps successful bodies at 131072
  bytes; keep that cap, so a 100-row full-description page can fail unavailable
  rather than be truncated. Initial UI pages should request 20. The session
  reader's separate 1024-byte/5000ms limits remain unchanged.
- Final BFF disclosure rechecks current Auth, original custody selection and
  the captured resource/action policy after upstream IO. The dashboard-specific
  `requireDisclosure(permit, budget)` receives the exact `DashboardTicket` through
  its permit; do not substitute the generic `BffAuthority` operation-only hook.
  No shared mutable request slot or generic profile-based disclosure grant.
  Checks are point-in-time, not atomic cross-service revocation guarantees.

## READ_OWN_JOBS accepting authority contract

Member 2 ratifies the following design boundary. **Member 1 co-sign is pending**
for its BFF integration, grant registration and final-disclosure semantics.
This specifies the next provider; it does not claim that provider exists.

| Boundary | Required accepting policy |
| --- | --- |
| Grant issuer and version | The logical issuer is the independently registered Marketplace owner-policy authority, owned by Member 2; Member 1 pins that issuer in the reviewed host registration. Auth issues session facts, User issues profile facts, and neither issues this resource grant by implication. The exact issuer identifier/registration version and provisioning owner require Member 1 co-sign before binding. The provider resolves the existing canonical UUID `grantId` and positive safe-integer `grantVersion` against that pinned issuer/current registry; changed, withdrawn, unknown or unavailable versions deny. Issuer/registration evidence is provider-private, not a new DashboardTicket/Permit or browser field. No global allowing registry is selected. |
| Exact ticket | Accept only the server-created `DashboardTicket`: current account/session, authenticated context/epoch, original login/admission binding and selection generation/fence, invocation UUID, exact `selection` including cursor/limit, action `READ_OWN_JOBS`, audience `MARKETPLACE`, method GET, native path `/internal/v1/marketplace/publisher/jobs` plus the canonical query. Ticket expiry is bounded by the existing five-second request budget and access/session deadlines. `MARKETPLACE` is the application audience, not a service-assertion audience. Browser roles, workspace, profile kind/revision and supplied account IDs cannot establish authority. |
| Exact permit | `authorize(ticket,budget)` returns the existing `{ticket,grantId,grantVersion}` shape with an exactly equal ticket. The BFF copies/freezes the original ticket/grant evidence. The issuer must bind the grant to this account/session, invocation, action, route, pagination and custody association; no later check may substitute a newer grant, account, selection or version. A new attempt needs independently current authority, not reuse of an expired permit. |
| Persisted ownership | Native `JobPublication.listOwned` enforces `marketplace_job.publisher_id = verified account` on every request. `nativeAssociations` validates every returned publisher ID before projection; `requireAssociation` independently verifies the original list scope and returned IDs against current persisted owner facts. Perform any remote association work outside locked callbacks, within the original budget, then recheck current local grant authority. A missing owner source fails unavailable; signed/session/profile assertions alone are insufficient. |
| Historical visibility | The same owner-scoped read can return retained OPEN and CLOSED jobs while the independent current read/disclosure grant and session remain valid. Closed is not missing and does not imply permission to reopen/publish/hire. Profile withdrawal alone neither grants nor revokes history: the current owner policy must decide the read independently. This grants no deleted-job recovery, Contract/assignment history, replacement inheritance, Admin exception or cross-account read. |
| Current revocation | `assertCurrent` verifies independent current registration/restore state. Synchronous `requireCurrent(permit)` rechecks the pinned issuer/registration, exact grant/version, action/account/list scope and expiry after each wait and before dispatch/projection/disclosure. Async positive checks, stale-positive fallback and profile-derived leases deny. Native session validity remains independently reselected. No network calls inside a locked local authorization callback. |
| Final disclosure | Preserve the implemented sequence: validate native associations; await `requireAssociation`; recheck current permit; project exact DTO; await `requireDisclosure`; recheck permit; reselect native Auth and encrypted custody and compare the original account/session/context/epoch/binding/token selection; finally recheck current permit/deadline before returning no-store JSON. Any observed withdrawal/expiry or uncertain dependency withholds the result. This is the final point-in-time boundary, not immediate global revocation or a lease through byte delivery. |

No new key, environment switch, DTO field, accepting default or registration is
installed by this contract. Grant identifiers are references, not bearer secrets.
Grant revocation must propagate into independently current local policy checks;
its concrete source, ordering, restart/restore behavior and provisioning are
review inputs for the provider PR, not an invented process-local positive cache.

For the READ_OWN_JOBS list, an empty `200 {items:[],nextCursor:null}` is valid only
after successful current session/custody, list-scope authorization, association
check (including an empty rows array), disclosure and final revalidation. The
server selects the owner; this route accepts no account/job selector. Invalid
selectors/unknown parameters are 400, and denial of the account/action grant is
403 without revealing resource existence. A foreign row in a native list is an
invalid upstream association: withhold the whole page as sanitized 503, never
filter it into a successful empty page. Missing/foreign exact-resource reads in
the other existing mappings remain concealed 404; this list-only policy creates
no Job-detail route or new foreign-ID lookup. Permission to inspect guessed IDs
is not inferred from possession of this owner-list permit.

### Pending Member 1 co-sign and next-provider evidence

- [ ] Co-sign the Marketplace policy-issuer registration/ownership, private
  grant/version resolution and immutable ticket/permit scope above. No literal
  accepting issuer, key custody or deployment manifest is approved yet.
- [ ] Co-sign OPEN/CLOSED history, profile-independent current policy, empty-page
  authorization and the action-403/resource-404/upstream-association-503 boundary.
- [ ] Co-sign the existing final-disclosure sequence and point-in-time revocation
  limit; agree the independent current registration/revocation/restore source with
  its owner before the accepting host is composed.
- [ ] Joint native Auth -> Marketplace -> restricted BFF evidence: owned/empty
  pages, closed history, wrong account/grant/version, revocation during lookup,
  stale custody selection, final-disclosure withdrawal and unavailable owner state.
  Provider absent must remain 503; no raw owner IDs/credentials in browser output.

These unchecked items prevent claiming joint ratification or an accepting runtime.
Member 2's design position does not ratify READ_APPLICATIONS or any other action.

## Sanitized browser error contract and current gaps

Use the existing [`createServiceBff`](../../packages/bff/http.ts) conventions;
do not forward Nest messages or native/provider bodies.

| HTTP | Exact browser body | Meaning |
| --- | --- | --- |
| 400 | `{"code":"INVALID_REQUEST"}` | Invalid ID/query/duplicate key/unsupported parameter |
| 401 | `{"code":"SESSION_INVALID"}` | Missing or authoritatively expired/revoked/invalid user session |
| 403 | `{"code":"FORBIDDEN"}` | Current identity lacks action/account-scope permission, or same-origin policy denies |
| 404 | `{"code":"NOT_FOUND"}` | Missing resource **or concealed nonparticipant resource**; do not expose existence |
| 503 | `{"code":"AUTH_UNAVAILABLE","recovery":"PENDING"}` | Missing accepting binding, unavailable authority/backend, timeout or invalid response; never an empty page |

Cross-account action-level denial is 403; guessed foreign Application/Offer IDs
remain concealed as 404, matching existing native detail predicates. Do not
convert those 404s to existence-revealing 403s. Implemented Publisher job-application
lookup likewise conceals missing/foreign jobs. Service-proof/configuration
failures are 503, not a claim that the user's credentials are wrong. No raw DB,
upstream text, token or PII is returned/logged. Unsupported records remain denied
or unmounted, never fabricated as successful empty collections.

[`internal-http.ts`](../../packages/bff/internal-http.ts) already separates native
service 401/403 from user SESSION_INVALID and maps downstream failures into fixed
BFF errors. Native Application list and Offer detail storage failures now use
fixed `503 MARKETPLACE_UNAVAILABLE` handling (#393/#394), with the BFF retaining
its sanitized 503 above. Do not repeat these completed normalization fixes.

## Implementation split and next PR order

1. **Completed:** #393 Application ownership/empty-page/error normalization,
   #394 Offer-detail normalization, #395 exact BFF/DTO/UI mappings, and #412
   record-driven dashboard navigation. Their existing code remains untouched;
   implementation/fixture evidence is not accepting provider approval.
2. **Current docs-only PR:** Member 2 records the scoped READ_OWN_JOBS design
   above; Member 1 reviews/co-signs the explicitly pending items. Other accepting
   action policies remain pending separate review.
3. **Next smallest implementation PR:** Member 2 supplies the approved current
   owner-policy/grant and persisted association source; Member 1 binds only
   READ_OWN_JOBS through the existing optional `DashboardRecordsOptions.authority`.
   Add joint native/restricted-role negative-path evidence above. Keep all other
   actions denied in that first provider and preserve default-unconfigured denial.
   Later accepting Application/Offer policies/providers are separate small PRs,
   reusing implemented routes/DTOs rather than rebuilding panels or backend fixes.
4. **Contracts remain DENIED.** The native
   [assignment controller](../../services/contract/src/contract-http.module.ts)
   exposes exact-ID facts; its
   [reviewed composition](../../services/contract/src/reviewed-runtime-composition.ts)
   registers Operations lookup, not browser participant access. Members 1/2 must
   separately agree participant registration, authoritative list/ID source,
   resource/history/disclosure policy and tests. Do not reuse Operations grants.

Member 2 design ratification is not joint sign-off or live approval. #389's opt-in User binding remains
non-production; actual registration/custody/restore provisioning and joint tests
stay separate. Admin/MFA and unsupported records remain locked. This contract
changes no runtime UI/service code, production default, nine-role grant,
`DOMAIN_ATTACHMENT_READY=False`, `CHAT_REDACTION_RELAY_ENABLED=false` or
`005_read_locks.sql`.
