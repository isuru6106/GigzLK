# Member 1 — PR #336 Step C preparation

18 December 2026. Review candidate only; no merge, deployment or runtime activation.

## Verified baseline and preservation

- Repository origin: `https://github.com/isuru6106/GigzLK.git`.
- Original local **and** observed remote/PR branch: `413bbc0ba401bfe3b69cfe5c83ac09950448e8e7`;
  comparison was 0 local-only / 0 remote-only commits. Existing Draft #336 targets main.
- Fetched main: `512a6adef81f4658ddb43c380b256d69c2737e50`. Its history contains
  #337 (`d727ca1`), #338 (`2739d4c`), #340 (`70b13b2`) and #339 (`512a6ad`).
- Clean existing redesign worktree rebased without conflicts. Rebased UI commit:
  `ceeeb7004a88e8e4f9a66bf8d55facc15dd89b03`. Main is an ancestor.
  Range-diff against the original UI commit shows only the inherited BFF test glob
  including `server/upstreams/*.test.ts`; merged behavior was retained.
- Root main, its `next-env.d.ts` modification and untracked generated AGENTS.md,
  all other worktrees and empty stash inventory were preserved. No reset/clean/stash.
  Applicable generated Next instructions and installed server/client guide reviewed.
- Read the entire updated FRONTEND_API_GUIDE, plus anonymous Jobs, protected search,
  account handlers, gateway, canonical Chat validators and related tests.
  The final Step C tip is recorded in PR #336 and the publication summary; this
  document does not use a self-referential commit hash.

## Complete Marketplace page inventory

Only `apps/marketplace/app` is active. No route groups, parallel/intercepted routes,
additional page trees or redirect-only pages were found. Loading/layout files add
presentation to these URLs, not extra pages. Public shells confer no account authority.

| URL | Source under `apps/marketplace/app/` | Audience / source and access boundary | Status / remaining blocker |
|---|---|---|---|
| `/` | `page.tsx` | Anonymous SSR marketing; `Discovery` GET same-origin jobs, limit3; no role inference | STATIC_SHELL + LIVE_PUBLIC_API_WIRED section; optional non-prod backend composition required, production denies |
| `/jobs` | `jobs/page.tsx` | Anonymous query UI → typed browser client → catch-all → public adapter if configured, otherwise denying business composition | LIVE_PUBLIC_API_WIRED; not deployment evidence |
| `/jobs/:id` (canonical UUID) | `jobs/[id]/page.tsx` | `JobDetail` GET BFF by ID; public OPEN read optional; listing-bound `ApplicationForm` POST remains independently authenticated/CSRF/durable | LIVE_PUBLIC_API_WIRED read + GATED_BFF_WIRED apply; no accepting custody |
| `/jobs/sample-cafe`, `/jobs/sample-events`, `/jobs/sample-retail` | same dynamic page | Explicit `demoJobs` fixtures; no applications; other non-UUID slugs 404 | MOCK_DATA; not real openings |
| `/jobs/samples` | `jobs/samples/page.tsx` | `JobBrowser` local sample search/location + separately labelled `LiveJobs` read form | MOCK_DATA + LIVE_PUBLIC_API_WIRED read (conditional); samples never replace failed reads |
| `/login` | `login/page.tsx` | `AuthScreen` + disabled `AuthAdmissionUnavailable`; safe local return path | UNAVAILABLE_OR_UNIMPLEMENTED accepting login/cookie continuity; no credential form |
| `/register` | `register/page.tsx` | `AuthScreen`; no credential submission | UNAVAILABLE_OR_UNIMPLEMENTED UI; strict handler exists but bootstrap/payload/custody deny |
| `/forgot-password` | `forgot-password/page.tsx` | `AuthScreen`; no token/email input or false confirmation | UNAVAILABLE_OR_UNIMPLEMENTED UI; delivery/custody still gated |
| `/worker`, `/publisher` | `[workspace]/page.tsx` | Public `sections` shell, no account loader/data | STATIC_SHELL; current role/session/resource authority needed |
| Other `/:workspace`, including `/admin` | same dynamic page | Explicit `notFound()` unless worker/publisher | UNAVAILABLE_OR_UNIMPLEMENTED; no Marketplace Admin authority |
| `/services` | `services/page.tsx` | Protected search + `ServiceWorkspace`, `DomainServices`, `DomainActions`, `RealtimeChat`; page-owned Chat cache; actual business reads/writes use BFF current authority | GATED_BFF_WIRED; normal dependencies and socket readiness deny |
| `/recommendations` | `recommendations/page.tsx` | `RecommendationBrowser` + `mockRecommendations`, explicitly synthetic; no ML HTTP | MOCK_DATA; reviewed live source/projection/custody absent |

There are no separate Chat, applications, verification or reset-confirm pages.
Chat/application forms above are features within their enclosing pages, not new
URLs. The separate `apps/admin` boundary is unchanged (its `/`, `/disputes`,
`/services` belong to that app); Marketplace `/admin` remains 404.

## Route handlers (not pages)

All source paths below are under `apps/marketplace/app/api/v1/`.

| Handler | Methods / purpose / boundary |
|---|---|
| `[...segments]/route.ts` | GET/POST dispatch only reviewed BFF operations: jobs list/detail/publish/apply; client-context; assignment; Payment read/approval; Chat open/history/send; Operations schedule read; Learning summaries/progress/enrol/ack; Crew summaries/create/join; Dispute summaries/history/open. Unknown aliases deny. See guide §3 for exact DTOs. Optional anonymous adapter intercepts GET jobs list/detail only. |
| `auth/login/route.ts` | POST login; GET/PUT/PATCH/DELETE/OPTIONS/HEAD also exported to shared handler solely to reject wrong methods; origin/CSRF/custody; normal503 |
| `auth/logout/route.ts` | POST logout; other exported methods reject; independent disabling/revocation outcomes retained |
| `auth/session/route.ts` | GET current custody check; other exported methods reject; no browser tokens |
| `auth/register/route.ts` | POST strict email/password; conditional201 REGISTERED only; normal503 |
| `auth/verify-email/route.ts` | POST strict token; conditional200 VERIFIED, no login; normal503 |
| `auth/password-reset/request/route.ts` | POST email; conditional202 RESET_REQUEST_ACCEPTED, no delivery evidence; normal503 |
| `auth/password-reset/confirm/route.ts` | POST token/newPassword; conditional200 PASSWORD_RESET_COMPLETE after durable confirmation; normal503 |
| `jobs/[jobId]/cancel/route.ts` | POST listing closure only, expectedRevision; dedicated listing namespace/CSRF/custody; normal503; JOB_CLOSED never confirms Auth cancellation |
| `status/route.ts` | GET503 INTEGRATION_NOT_CONNECTED, not health/authority |

`robots.ts` → `/robots.txt` and `sitemap.ts` → `/sitemap.xml` are metadata routes,
not account handlers. Indexing still requires explicit owner-approved origin;
default noindex/empty sitemap remains. No new Auth admission recovery route mounted.

## Search contract and composition discrepancy

Anonymous path: `/jobs` URL → `parseDiscovery` → explicit `discoveryUrl` allowlist
→ existing typed `jobs.list` browser call → GET `/api/v1/jobs` → configured
`createAnonymousJobs` → native GET `/public/v1/marketplace/jobs`. Only `q`, `after`,
`limit` leave the UI. Keyword trims, max120, no NUL/ill-formed Unicode; empty UI
keyword is omitted. Cursor must be canonical lowercase UUID (empty invalid).
Limit1..100/default20; UI choices10/20/50. Backend searches literal wildcard text,
OPEN/public columns only, exclusive ascending UUID with nextCursor, no fake totals.
Changes to keyword/page size clear the cursor. Abort + generation suppress stale
responses; back/reload restore the query. No client-side global filtering/sorting.

Protected search is deliberately separate at `/services#protected-search`, using
the existing authenticated business BFF client, no retry/fallback. Each request
explicitly includes `sort`, so it cannot silently become a q-only anonymous read.
`minPay`/`maxPay` are inclusive positive integer LKR **minor units**,1..2147483647,
min<=max. Native mapping is `minBudgetMinor`/`maxBudgetMinor`; no float conversion.
Exact sorts: `id_asc`, `id_desc`, `pay_asc`, `pay_desc`, `newest`, `oldest`.
Pay means publisher budget; dates mean publication time; ties use UUID in matching
direction. New submitted selectors/order discard previous cursor; Next retains them.
No shared response cache (`no-store`).401 sign-in needed,403 permission denied,
503 service unavailable remain separate; no redirect/credential deletion.

**Open composition decision, Members 2/4:** public and protected browser contracts
currently name the SAME GET `/api/v1/jobs`. `server/upstreams/runtime.ts` selects
the anonymous adapter for every GET list/detail when public origin is configured,
even if the request has a session. It rejects protected selectors400; it does not
fall through to authenticated search. Without that optional origin, normal business
composition denies503. No new endpoint, authority selector or session fallback is
invented here. Owners must agree a reviewed protected attachment before live rich
search can coexist with anonymous reads. Tests of rich success use labelled mocks
or an explicitly constructed BFF, not the normal production factory.

`category`, `location`, `shiftType` are unavailable, despite parser forwarding
support: native authority/schema population is absent and native search returns
503 JOB_FILTER_NOT_AVAILABLE. UI rejects them before network, names the unsupported
filters, retains entered values/URL, and never fabricates empty/successful results.
Protected filters on `/jobs` are likewise rejected before any anonymous request;
invalid URL states expose no retry that would silently drop selected filters.

## Chat redaction

Canonical native `body:null` becomes `MessageView.text:null,deleted:true`.
HTTP history/send and realtime render **Message unavailable**, with original
sequence/time/position retained; no deletion reason/actor, tooltip or text preview.
Page-owned bounded (1000 identities) cache is shared by HTTP and realtime views,
keyed by conversation + sequence; immutable sender/time must match. Null is
irreversible within that scope, including delayed sends/ACKs, duplicates, older
history pages and rejoin. Duplicate sequence rows are replaced, not appended.
No optimistic plaintext is rendered. Cache exhaustion/conflicting identities
deny new data rather than evict tombstones or silently restore content.

There is **no revision/redaction timestamp** on this wire. After-only history
cannot discover older redactions; HTTP manual refresh can receive them, but no
new moderation event/full-window invalidation is invented. Mounted-cache memory
does not promise persistence after reload or navigation. Authoritative full-window
invalidation/reconnect/disclosure remains a Member 3/2/4 acceptance prerequisite;
Socket.IO gates remain false. Do not enable live moderation based on this cache.

## Verification and remaining owners

Results are recorded after executing checks below; test transport is never runtime
acceptance. Installed locked dependencies already matched the unchanged lockfile;
no reinstall/version changes were required for this Step C delta.

- `npm run test:ui-contracts`: 13 unit groups (9 Step C +4 existing).
- `npm run test:bff`: 203 groups, including anonymous allowlist/credential-isolation over real local HTTP, transport projection and real
  loopback HTTP protected BFF / Socket.IO redaction tests with synthetic authority.
- `npm run test:admission-ui`:29 groups.
- `npm run typecheck`, `npm run lint` (zero warnings), `npm run build`.
- Chromium via isolated production server3120: 74/74 executions passed (37 cases × desktop/mobile); final full rerun passed after mobile form/axe and conflicting-identity send checks. A further12/12 Step C rerun passed on the final build after a copy-only availability correction.
  Browser route interception labels synthetic public/protected/Chat successes;
  unconfigured actual local routes deny. Five widths1440/1024/768/390/360,
  axe/keyboard/reduced motion/no-JS/reflow remain covered. No shared/live backend,
  real session, gateway stack, email/payment provider or PostgreSQL acceptance run.
- `git diff --check`; ancestor and pre/post-rebase range-diff review.

The first browser run passed70/74; two tests per viewport exposed stale fixtures
(registration now mounted503 instead of404; Chat history fixture missing `?after=0`).
Fixtures were corrected without weakening denial or tombstone assertions.

Members 2/4: protected/public composition, accepting pre-auth/session/CSRF/payload
and durable custody attachment. Member 2/3: reset/email enumeration and delivery,
URL-token removal UI acceptance before collecting tokens. Member 3/4: reviewed
socket cookie handshake, gateway Upgrade and authoritative redaction invalidation.
Members 2/3/4: missing metadata/listing fields, Payment/inbox/Reviews/ML mappings
and disclosure. Member 1: later accepting forms/navigation, Admin redesign and
authorized SEO/deployment acceptance after owners close these boundaries.

Screenshots: [desktop Chat tombstone](../screenshots/member1-step-c/chat-tombstone-desktop.png) and [mobile](../screenshots/member1-step-c/chat-tombstone-mobile.png), captured from synthetic HTTP responses on the local production bundle.

No source changes to backend contracts, gateway/config examples, Auth custody,
normal runtime factories, production gates or private material. No real `.env` files
read/populated, TLS bypass, accepting grant registration, deployed production services,
activation, merge or deployment. PR #336 remains the single existing Draft PR.
