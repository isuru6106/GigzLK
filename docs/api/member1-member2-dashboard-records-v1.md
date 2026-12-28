# Worker/Publisher dashboard records: Member 1 + Member 2 v1

Status: **PROPOSED_FOR_JOINT_REVIEW**, not runtime activation or owner sign-off.
Baseline: `origin/main f35bd49`, including merged #387 and #389. This PR changes
documentation only. Native support below is implemented; new browser mappings
and DTOs below are proposed unless explicitly identified as existing.

## Authority and source boundaries

`GIGZLK_MARKETPLACE_PROFILE_FACTS_V1` supplies ACTIVE profile `kind`/`revision`
only. It grants no resource/action/disclosure permission or revocation lease.
[`dashboardGate`](../../apps/marketplace/lib/session-ui.ts) returns
`profile-verified`, not permission to load records. The existing
[`UserDashboard`](../../apps/marketplace/components/user-dashboard.tsx) still
locks record panels and does not claim an empty account. These behaviors stay
until independently authorized BFF record wiring is reviewed and implemented.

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
are appended to `/internal/v1/marketplace` unless stated otherwise. New paths
are **PROPOSED_NOT_MOUNTED**, not permission to forward arbitrary native routes.

| Record / browser path | Actual native path | Independent permission and persisted scope | Dashboard status |
| --- | --- | --- | --- |
| Publisher jobs: `/api/v1/publisher/jobs` | `/publisher/jobs` | `READ_OWN_JOBS`; `publisher_id = verified account` | Native ready; new BFF mapping |
| Worker applications: `/api/v1/applications/me` | `/applications/me` | `READ_APPLICATIONS`; `applicant_id = verified account` | Native ready; new BFF mapping |
| Publisher applications: `/api/v1/jobs/:jobId/applications` | `/jobs/:jobId/applications` | `READ_APPLICATIONS`; exact job's `publisher_id = verified account` | Native exists; owner/existence and outage gap below |
| Participant application: `/api/v1/applications/:applicationId` | `/applications/:applicationId` | `READ_APPLICATIONS`; bound applicant OR publisher of its persisted job | Native ready; new BFF mapping |
| Account offers: `/api/v1/offers` and `/api/v1/offers/:offerId` | `/offers` and `/offers/:offerId` | `READ_APPLICATIONS`; persisted `worker_id` OR `publisher_id = verified account` | Native exists; new BFF mappings and read-error normalization |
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

## Proposed exact browser-safe DTOs

These allowlists use existing native fields only; they are not new database
records or implemented Application/Offer BFF types. `JobRecord` reuses the existing
[`JobView`](../../packages/bff/service-contracts.ts). `AssignmentRecord` matches
its existing `AssignmentView`, but remains denied for dashboard attachment.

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

Member 1 must add exact parsers/projections and reject unknown/duplicate browser
fields, malformed values or mismatched resource echoes. Native responses may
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
  Proposed browser mappings use those same bounds, reject repeated/unknown keys,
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
  Current `ApplicationManagement.listForJob` returns an empty page for foreign
  or missing jobs through its SQL predicate; it does not separately prove job
  ownership/existence. **Block Publisher application-panel enablement** until
  that precondition is verified and missing/foreign jobs share concealed 404.
- Preserve same-origin credentials, no-store request/response, redirect rejection,
  strict UTF-8/JSON, abort/generation fencing and a proposed 5000ms overall dashboard
  read deadline. The existing internal transport caps successful bodies at 131072
  bytes; keep that cap, so a 100-row full-description page can fail unavailable
  rather than be truncated. Initial UI pages should request 20. The session
  reader's separate 1024-byte/5000ms limits remain unchanged.
- Final BFF disclosure must recheck current Auth, original custody selection and
  the exact captured resource/action policy after upstream IO. Existing
  `BffAuthority.requireDisclosure(context, operation, budget)` has no resource
  argument: bind the original input immutably per invocation via host authority;
  no shared mutable request slot or generic profile-based disclosure grant.
  Checks are point-in-time, not atomic cross-service revocation guarantees.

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
convert those 404s to existence-revealing 403s. Proposed Publisher job-application
lookup must likewise conceal missing/foreign jobs. Service-proof/configuration
failures are 503, not a claim that the user's credentials are wrong. No raw DB,
upstream text, token or PII is returned/logged. Unsupported records remain denied
or unmounted, never fabricated as successful empty collections.

[`internal-http.ts`](../../packages/bff/internal-http.ts) already separates native
service 401/403 from user SESSION_INVALID and maps downstream failures into fixed
BFF errors. Native Application list queries and Offer detail queries do not all
normalize storage failures themselves; add fixed `503 MARKETPLACE_UNAVAILABLE`
handling before exposing them, with the BFF retaining its sanitized 503 above.

## Implementation split and next PR order

1. **Member 2: smallest backend gap PR.** Harden existing application list
   boundaries in `services/marketplace/src/marketplace.ts`: verify exact Publisher
   job ownership/existence before `listForJob`, conceal foreign/missing equally,
   and normalize list storage failures; preserve existing detail 404/503 handling.
   Add PostgreSQL/HTTP tests for own
   empty vs foreign/missing, preserved history, permissions and dependency failure.
   No new role, migration, endpoint or DTO storage is required. Extend equivalent
   Offer detail error normalization as its own small follow-up before Offer wiring.
2. **Member 1: smallest BFF/UI PR.** Add only Publisher-owned Job list input/output
   mappings and the independently authorized host binding using existing
   `READ_OWN_JOBS`; wire that single panel in `user-dashboard.tsx`. Native owner
   Job listing already supports it, so this work can be reviewed alongside step 1.
   Change `packages/bff/service-contracts.ts`/`http.ts` in that future PR, not here.
   Preserve `session-ui.ts`/session generation fences: verified profile metadata
   stays distinct from resource authorization. Other panels remain locked.
3. **Member 1, after the relevant Member 2 fixes:** separate Worker Application,
   Publisher per-job Application and shared account Offer read panels. Test exact
   projection/ownership, stale responses, revoked sessions/grants, unknown fields,
   concealed foreign records and unavailable vs authorized empty results. Do not
   install accepting dashboard authority from an origin URL or profile kind alone.
4. **Contracts remain DENIED.** The native
   [assignment controller](../../services/contract/src/contract-http.module.ts)
   exposes exact-ID facts; its
   [reviewed composition](../../services/contract/src/reviewed-runtime-composition.ts)
   registers Operations lookup, not browser participant access. Members 1/2 must
   separately agree participant registration, authoritative list/ID source,
   resource/history/disclosure policy and tests. Do not reuse Operations grants.

Review of this proposal is not live approval. #389's opt-in User binding remains
non-production; actual registration/custody/restore provisioning and joint tests
stay separate. Admin/MFA and unsupported records remain locked. This contract
changes no runtime UI/service code, production default, nine-role grant,
`DOMAIN_ATTACHMENT_READY=False`, `CHAT_REDACTION_RELAY_ENABLED=false` or
`005_read_locks.sql`.
