# Marketplace blue UI redesign handoff

18 December 2026. Baseline `374188ba83ef1cc4e57676bbc9cfb5bf10cab65e` (#335).
Branch: `feat/gigzlk-marketplace-ui-redesign`. Review candidate, not deployment.

> Step C update: rebased onto `512a6ad` (#337–#340). Current contracts, full route
> inventory, search composition limitation, Chat tombstones and fresh verification
> are in [the Step C report](member1-step-c-preparation-v1.md). The implementation
> narrative below is the historical pre-rebase snapshot; its missing-contract
> statements are superseded by that report. No activation is implied.

## Contract and workspace review

Read all 675 lines of `docs/FRONTEND_API_GUIDE.md` before editing Marketplace.
Verified the normal Auth/BFF factories, BFF schemas, native Marketplace controller
and gateway. The guide's disconnected status matches these sources. The known
native Chat `body:null` versus BFF string conflict remains unresolved and disabled.
Native registration/email verification do not constitute browser mappings; no
password-reset contract exists. Neither a public anonymous listing endpoint nor
a public business gateway is configured. No guessed `NEXT_PUBLIC_*` gateway/token
configuration is added. See the [integration matrix](member1-marketplace-redesign-matrix.md).

Root main already matches origin/main but has an unrelated `next-env.d.ts` edit
and untracked generated `apps/marketplace/AGENTS.md`. Those are preserved, along
with stashes and existing worktrees. The generated app instructions were read;
relevant installed Next 16.5 layout, server/client, metadata and font guides were
consulted. PR #334 is still open; this implementation starts from main, supersedes
its Forest/Lime visual direction and does not merge/overwrite that worktree.

## UI and supported interactions

- `/`: server-rendered navy hero, working keyword search to `/jobs`, original CSS
  work illustration, category discovery, current BFF listing section, accessible
  WORKER/PUBLISHER steps, advisory matching and separate payment status explanation.
  No fake statistics, reviews, verified identities, public profiles or escrow claim.
- `/jobs`: keyword search, result-size selection, server order and UUID next-cursor
  paging. URL uses only `q`, `after`, `limit`; state restores on reload/back/forward
  and Next navigation. Keyword/size changes drop the cursor. Reads abort and use a
  generation guard against late responses. Explicit submit replaces unnecessary
  per-keystroke traffic; safe retry is user-triggered. No fabricated total/page count.
- Search-options sidebar becomes a nonmodal disclosure panel on mobile, with focus
  entry, Escape/close return, applied keyword chip and clear action. Unsupported
  category/location/pay/shift/availability/verification/sort filters are not controls.
  Category links browse all records without invented taxonomy IDs.
- `/jobs/:uuid`: authorized detail read, desktop sticky action card, normal-flow
  mobile action area, description and explicit missing field labels. A dedicated
  application form binds the current listing ID in props, never an editable actor,
  role or generic operation selector. Duplicate clicks are suppressed immediately;
  pending/success lock the form. Validated response alone confirms local application
  recording, not an offer/assignment. Closed listings show no application form.
- `/jobs/samples`: existing synthetic browser/filter/detail flows remain explicitly
  separate. Native service errors never cause invisible fixture substitution.
- `/login`, `/register`, `/forgot-password`: readable split-screen layouts with
  honest unavailability, real internal navigation and no credential collection.
  No fake reset-email, login or registration success. Existing admission lockout
  UI stays on login. Only allowlisted local return paths are used; external URLs,
  protocol-relative paths, query injection and API paths fall back to `/jobs`.
- Existing `/services`, `/recommendations`, worker/publisher shells and sample
  details remain available. Operational forms retain their reviewed behavior.

## Exact wire use

All new calls reuse `packages/bff/browser.ts`; no competing REST client.

| Method / same-origin path | Exact data | Conditional result |
|---|---|---|
| GET `/api/v1/jobs` | `q?`<=120, `after?` canonical UUID, `limit`1..100 | JobPage; homepage limit3, browse default20 |
| GET `/api/v1/jobs/:id` | UUID; no body/query | Job safe projection |
| GET `/api/v1/client-context` | No body/query | Independently validated CSRF token before mutation |
| POST `/api/v1/jobs/:id/applications` | JSON `{message}` nonblank <=2000; same-origin CSRF | Application matching original job ID |

The existing client supplies no-store, same-origin credentials, strict bounded
JSON validation, no redirects, abort/10-second deadline and no automatic mutation
retry. Server credentials remain at the existing BFF boundary. Preflight 401/403
remain distinct; operational failures never mean bad passwords. After dispatch,
uncertain non-200/timeout outcomes remain pending under the existing durable-owner
requirements. The UI's sessionStorage marker contains only pending operation
tracking, never authentication/passwords; it is not durable business authority.
No reset/clear/replacement operation is introduced for unresolved writes.

**No new socket connection/events are wired.** Existing service-preview socket
code remains disabled; accepting handshake, redaction and history/reconnect review
are unresolved. No job ID is treated as a conversation ID. Header stays anonymous
safe: the documented session code does not supply role/resource/MFA authority for
privileged menus, notification badges or user-specific navigation.

## Visual, accessibility and SEO boundaries

`components/marketplace/design.css` centralizes the specified semantic blue tokens
and scoped Marketplace overrides; Admin/shared UI source is untouched. Space
Grotesk / Plus Jakarta Sans are locally served variable Latin WOFF2 via next/font,
22,288 / 27,348 bytes. Fontsource 5.3.1 licenses are retained under `public/brand`.
Lucide 1.94.0 supplies icons. Existing pinned Next/React/Tailwind versions remain.
No installed Motion dependency existed; short CSS transitions/reveal suffice, with
reduced-motion support and visible content fallback. No continuous decorative motion.
The existing GigZLK wordmark is retained, with blue styling; no new verification mark.

Navigation has expanded/control state, hidden closed content, Escape and selection
focus return. Tabs support arrows/Home/End and exact associations. Search, status
and application controls have labels and live announcements. Screens use one H1.
Testing covers five widths and 720 CSS-pixel reflow as a 1440-at-200% equivalent;
this is not a claim of every OS/browser zoom configuration or assistive technology.

The inherited global loading boundary was scoped to operational routes to keep
public content server-rendered and visible without JavaScript. Only search/results,
tabs and navigation/application interactions use client components. No authenticated
API results enter a shared server cache.

Default metadata remains `noindex, follow`; empty sitemap, no fake JobPosting or
rating schema. Public demo pages remain crawlable to read noindex. Indexing an
owner-verified HTTPS homepage requires production build plus explicit
`GIGZLK_PUBLIC_SITE_ORIGIN` and `GIGZLK_PUBLIC_INDEXING=approved`; no values are
installed. Canonical is absent otherwise, sitemap excludes all account/API/sample
and user-specific routes. This metadata approval never enables service authority.
No public origin, legal/contact/social destination or partnership is fabricated.

## Verification and preview

Commands in `apps/marketplace` (Node24 / npm11):

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run start
```

Install Chromium first if needed: `npm.cmd exec -- playwright install chromium`.
Default preview `http://127.0.0.1:3000`; local browser suite used an owned production
server at3120 to avoid disturbing existing preview processes. For another port:
`node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3120`.
Keep all default-deny/indexing approval settings unset. Build does not deploy.

Local evidence: typecheck, zero-warning lint and production build passed; 190 BFF
tests, 29 admission UI tests, 4 UI/origin unit groups and 62 Chromium browser
executions passed. The browser total is 34 existing plus 28 redesign executions.
Five widths cover home/browse/login with axe WCAG A/AA and screenshots; no violations.
Additional tests cover exact BFF calls/DTOs, successful and uncertain applications,
denied preflight/no POST, closed listings, malformed/empty/401/403/503 reads,
URL/cursor/back/reload, stale responses, menu/tabs, reduced motion, no-JavaScript
public content and equivalent 200% reflow. Initial input-role/old-locator failures
were corrected; obsolete runs are not counted as passes.

Screenshots: [home desktop](../screenshots/member1-marketplace-redesign/home-desktop.png),
[home mobile](../screenshots/member1-marketplace-redesign/home-mobile.png),
[browse desktop](../screenshots/member1-marketplace-redesign/browse-desktop.png),
[browse mobile](../screenshots/member1-marketplace-redesign/browse-mobile.png),
[login desktop](../screenshots/member1-marketplace-redesign/login-desktop.png),
[login mobile](../screenshots/member1-marketplace-redesign/login-mobile.png),
[detail desktop](../screenshots/member1-marketplace-redesign/detail-desktop.png) and
[detail mobile](../screenshots/member1-marketplace-redesign/detail-mobile.png).
Detail screenshots use explicit test transport records, not live marketplace data.

Lighthouse 13.8.0, Windows/Chromium159 production preview, mobile simulation with
150ms RTT /1638.4Kbps and4x CPU slowdown: **100 Performance, 100 Accessibility,
63 SEO**, LCP **0.768s**, CLS **0**, TBT **84ms**. Initial browser transfer **221,127
bytes** including fonts/scripts. One lab sample, not a median or field result;
SEO is penalized by intentionally retained demo noindex. No public indexing or
content/authority bypass was used to improve a benchmark. INP and real-device
Core Web Vitals are unmeasured. The initial networkidle-based measurement harness
timed out; the recorded run waits for the actual loaded/disconnected result and
font readiness. Speculative link prefetch is disabled on the new public screens.
The [measurement summary](../screenshots/member1-marketplace-redesign/lighthouse-mobile.json)
includes settings and non-passing audits; framework JS remains a follow-up concern.

Browser fixtures exercise conditional successful/denied/error wires only in tests; they
are not live backend authorization. No PostgreSQL migrations or shared services
are started for the redesign. Existing Auth/BFF/listing integration suites remain
the responsibility of their hosted jobs; new UI does not claim fresh local SQL/TLS
acceptance. Real hardware, other browser engines and field INP remain unmeasured.

Dependency audit reports two inherited high findings in the unchanged Socket.IO
client chain (`engine.io-client`6.6.8 /root `ws`8.21.3). No unrelated realtime
version upgrade is bundled into this UI review. New runtime dependencies are only
the two local font packages and Lucide; axe is development-only. No motion framework.

## Remaining dependencies

Current session/resource/disclosure/CSRF/signing/durable mutation composition;
actual public gateway/TLS/CORS plan; accepted registration/reset/verification
browser contracts; supported richer filters/fields; authorized Socket.IO handshake
and redaction mapping; inbox/PayHere/reviews/ML BFF contracts; legal/contact and
production deployment/indexing approval. Auth/payment forms are deliberately
unavailable until their browser contracts and runtime authority exist.
