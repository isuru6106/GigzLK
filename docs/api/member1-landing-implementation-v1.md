# Member 1 public landing page — implementation handoff

14 December 2026. Branch `feat/member1-landing-redesign`, based on main `f5c4c75`.
Review candidate only: no merge, deployment or runtime activation.

## Scope and navigation

The nine requested sections are implemented: shared header; hero/curved showcase;
six-category discovery; Worker/Publisher steps; matching explanation; coordination
and separate financial statuses; About; native FAQ; final CTA/footer. No invented
statistics, provider/logo wall, repeated bento features, registration form, AI orb,
video, payout guarantee or fabricated legal/contact destination is included.

The existing sample browser and actual denying live-discovery controls move from
`/` to `/jobs`. Its filters, details and service error behavior remain intact.
Category links open that browse page without invented backend category IDs.
Post a job opens the existing disconnected publisher workspace, Sign in opens the
existing unavailable login page, and matching opens the existing explicit preview.
The header/footer retain navigation to worker, publisher and service previews.
No live failure becomes sample success. No authentication/payment flow is added.

The old global loading boundary streamed the homepage into a hidden container
that required JavaScript to reveal it. Loading states are now scoped to jobs,
login, services, recommendations and workspace routes, keeping the public page
visible without hydration. The rest of the page remains server-rendered; header,
audience tabs and the showcase are small client islands. No animation library.

## Visual system and assets

Forest/Lime, surface, text, control, focus and semantic tokens are centralized in
`apps/marketplace/components/landing/landing.css`, scoped to Marketplace. The
shared Admin stylesheet and backend configuration are untouched. Manrope is a
locally served variable Latin WOFF2 via Next font optimization: 24,532 bytes,
`@fontsource-variable/manrope` 5.3.2, OFL-1.1. No unsupported translated content
or extra font family is introduced. Lucide React 1.91.0 supplies outline icons.

All nine showcase SVGs, About artwork, sharing artwork and arrow logo/favicon are
original repo-authored illustrations. No stock image is represented as a real
Sri Lankan worker, publisher or vacancy. Source SVGs and the generated sharing PNG
are in `apps/marketplace/public/landing`; font license is retained there as
`Manrope-OFL.txt`. No remote image URL or stock-photo license dependency.
The logo is a **proposed brand asset**, with no trademark-clearance claim.
Approved, licensed authentic photography remains an asset gap, as permitted by
the specification's SVG fallback. No generated portrait or invented employer.

Measured token contrast: body/canvas 12.06:1; secondary/canvas 5.72:1;
white/forest 7.26:1; deep/lime 9.93:1; control/white 3.93:1;
blue focus/canvas 6.32:1. Axe checks the actual rendered layouts as well.

## Motion and accessibility

Desktop uses a geometry-driven CSS 3D arc with upright cards and gaps. One slow
continuous drift has an explicit pause/resume control, hover/focus pause,
IntersectionObserver offscreen suspension and document-visibility suspension.
Observers/listeners clean up on unmount. Reduced motion disables animation in CSS
from first render. Mobile uses six static, manually scrollable cards; the region
is keyboard focusable. The pause preference is retained locally in component
state; mobile/reduced-motion CSS stays static regardless of that preference.
Artwork is decorative with no repeated links/tab stops, and essential work
categories are independently available in the category section.

Mobile menu has expanded/control state, hidden closed navigation, Escape focus
return and selection closure. Worker/Publisher tabs implement arrow/Home/End
keyboard selection and tab/panel associations. Native details/summary FAQ works
without JavaScript. Headline and hero actions do not rely on motion.

## SEO and environment

Normal/demo output remains **noindex, follow** with no invented canonical,
production origin or absolute sharing-image URL. Public demo pages remain
crawlable so noindex can be read; robots is not access control. Private app/API
prefixes are excluded, and Admin indexing is untouched.

Only an explicitly approved production build may set:

```text
GIGZLK_PUBLIC_SITE_ORIGIN=https://<owner-verified-public-origin>
GIGZLK_PUBLIC_INDEXING=approved
```

These are public-site metadata settings, **not service/runtime authority**. They
do not enable BFFs, login, payments or sockets. The owner must verify ownership,
environment and public launch readiness before configuring either setting.
Syntax guards reject missing approval, non-production mode, HTTP, credentials,
paths/query/fragments, localhost/IP and test/invalid origins. Production builds
must be rebuilt after configuration changes. Staging must leave approval unset.
An approved origin supplies homepage canonical and original sharing image URLs;
the sitemap includes only `/`. Default sitemap is empty. No private routes,
sample listings, JobPosting, fake ratings, Organization claims or hreflang.
The title/copy continue to identify the university preview honestly.

## Local preview and verification commands

From `apps/marketplace`, with Node 24 / npm 11:

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run test:bff
npm.cmd run test:admission-ui
npm.cmd run test:landing
npm.cmd run build
npm.cmd exec -- playwright install chromium
npm.cmd exec -- playwright test
npm.cmd run start
```

Preview: `http://127.0.0.1:3000/`; preserved browse: `/jobs`. Keep indexing
approval unset for local/demo use. Local checks used an isolated port 3110;
performance checks used 3111. Neither creates an accepting runtime composition.
Screenshots: [desktop](../screenshots/member1-landing/desktop.png) and
[mobile](../screenshots/member1-landing/mobile.png).

## Actual verification and measured limits

- Marketplace typecheck, zero-warning lint (including shared BFF checks) and
  production build passed. 190 BFF tests and 29 admission UI tests passed.
- 50 Chromium Playwright executions passed in the completed milestone run:
  34 existing browse/service/admission executions and 16 new landing executions.
  Axe WCAG A/AA checks at all five widths reported zero violations. Menu Escape,
  selection closure, tab arrows/Home, FAQ, gallery pause/offscreen/reduced motion,
  no-JavaScript content and safe demo metadata/sitemap are exercised. A dedicated
  origin regression checks twelve approval/invalid/valid environment combinations.
- Screenshots were visually inspected for desktop/mobile. Initial failed attempts
  are not passes: keyboard gallery access, test selectors and inherited streamed
  no-JavaScript hiding were corrected. No test assertion or gate was removed.
- Windows x64, Node 24.23.0, Next 16.5.0, React 19.3.1, headless Chromium 159,
  Lighthouse 13.8.0, local production build, standard mobile simulated network
  (150ms RTT / 1638.4Kbps) and 4x CPU slowdown. One before/one after-prefetch sample;
  this is not a median or field measurement. Host variance remains possible.

| Mobile lab metric | Initial run | After disabling speculative prefetch |
|---|---:|---:|
| Performance | 80 | 92 |
| Accessibility | 100 | 100 |
| SEO | 66 | 66 |
| LCP | 0.793s | 0.774s |
| CLS | 0 | 0 |
| Total blocking time | 863ms | 341ms |

The Performance >=90 and Accessibility >=95 targets passed in the latter sample;
**SEO >=95 did not pass**, because `noindex` is deliberately retained. There is
no production SEO acceptance claim. TBT is not INP; field INP/Core Web Vitals are
unmeasured. Lighthouse also reports framework/legacy JS and main-thread follow-up
opportunities. No different content is served to benchmark agents.

Initial mobile browser transfer was 196,231 bytes including the local font and
initial artwork; Lighthouse recorded 200,855 bytes, both below the 1MB budget.
HTML-referenced JS assets gzip to 190,131 bytes (8 files), compared with 188,382
bytes (9 files) in the preserved #307 homepage build: net +1,749 bytes, below the
50KB incremental target. This net entry comparison includes shared framework and
is **not isolated landing-only module attribution** or a framework-free JS total.

Machine-readable [after](../screenshots/member1-landing/lighthouse-mobile.json)
and [before](../screenshots/member1-landing/lighthouse-before-prefetch-change.json)
summaries retain scores, settings and non-passing audits. To repeat, run the
production preview and Lighthouse 13.8.0 mobile with its default simulated
throttling and `--only-categories=performance,accessibility,seo`; point CHROME_PATH
at your installed Chrome/Chromium if necessary. Do not enable indexing to improve
the demo score. Broader browser engines and real mobile hardware remain untested.

`npm audit` reports two inherited high findings in the unchanged Socket.IO client
dependency chain (`engine.io-client` 6.6.8 / root `ws` 8.21.3). The same versions
exist on baseline main. This landing patch does not silently upgrade the reviewed
realtime dependency chain; its security update needs an affected-scope follow-up.

## Remaining launch dependencies

Approved authentic photography; brand review; genuine legal/contact content;
verified public origin and indexing approval; translated content before language
metadata/fonts; accepting Auth/BFF custody and gateway review; the separate Auth,
PayHere and inbox UI milestones; production deployment approval. Existing financial
semantics, service contracts, default-deny gates and Admin remain unchanged.
