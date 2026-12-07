# Member 1 progress

## Starting baseline — 7 December 2026

- Workspace initially empty. Windows/PowerShell and VS Code were available;
  Git, Node/npm and gh were absent from PATH and common install locations.
- Cloned the specified repository into the empty workspace, without git init.
- Inspected commit: `595be1f1863ebd3c6bd88cea501a2692b3ec8f5f5a8d51fbbf3b2a1511cc8772`.
  Clean `main...origin/main`; recent merge PR #267. Fetched remote references.
- No applicable AGENTS.md, root README, apps/, packages/, Member 1 trackers or
  existing frontend lockfiles found. Existing service installs use separate npm
  locks and Node 24. No other member's service or workflow was changed.
- Current branch: `feat/member1-marketplace-foundation` (created locally).
  Git identity supplied by user and configured repository-locally.
- Reviewed repository architecture, service and workflow conventions, Member 4
  checklist, Auth login reference/browser-delivery documents, ML API/docs and
  original fixtures, Operations README and Dispute API/summary/coordination/events.
- Auth reference workflow remains isolated and default-denying. Older issuance
  documents lag its source description; neither establishes browser delivery.
  Operations is Java 21 and denies business routes; existing Member 2 services
  remain NestJS. No backend rewrite or backend test execution was undertaken.
- Test totals printed in other members' documents are reported historical
  evidence only, not tests rerun by Member 1.

## Foundation implementation

- Independent Marketplace and Admin Next.js App Router apps with TypeScript,
  Tailwind integration, shared CSS theme, independent manifests and lockfiles.
- Marketplace: responsive navigation, sample browse/filter/empty/detail,
  Worker/Publisher shells, explicit disconnected sign-in, loading helper.
- ML preview reads original fixtures unchanged through explicit wire-to-UI
  mapping. Preserves ordering, null/zero and unknowns; both mismatch filters off
  by default. Loading/empty/unavailable/unauthorized are distinct demo states.
- Admin: independent overview and disconnected dispute-review shell. No records,
  statistics, privileged commands, localStorage roles, cookies or credentials.
- Node-runtime readiness routes return 503/no-store. No live service adapters,
  Auth session implementation, automatic retries or financial calculations.
- Added scoped frontend CI, Chromium desktop/mobile tests, Windows setup guide
  and terminal environment helper. Domains are planning assumptions only.

## Commands/checks actually executed

- Environment: PowerShell version, OS version, Get-Location, Get-Command,
  common executable paths, directory listing, VS Code extension listing.
- `winget install --id Git.Git --exact --source winget ...` and GitHub.cli
  succeeded; installer hashes verified by winget.
- Node official release metadata, ZIP and SHASUMS256 checked; `node --version`
  = 24.23.0, `npm --version` = 11.21.3. `git --version` = 2.56.1.windows.2.
  GitHub CLI installed version 2.106.1; `gh auth status` not signed in.
- `git clone`, status, log, remotes, branch inventory, fetch and feature branch.
- Official npm metadata checked for versions, Next engine/React peers and lint
  compatibility; TypeScript kept at 5.9.3 instead of incompatible latest 7.x.
- First npm installs stalled on UNABLE_TO_VERIFY_LEAF_SIGNATURE. Stopped only
  those npm processes. Node fetch with NODE_USE_SYSTEM_CA=1 returned HTTP 200;
  restarted installs with system CA trust, TLS verification still enabled.
- `npm ci` passed independently in both apps; each reported zero audited
  vulnerabilities. Both apps passed `npm run typecheck`, `npm run lint`
  (zero warnings) and `npm run build`.
- Initial typecheck caught an incorrect relative fixture path, corrected.
  Initial lint caught anonymous PostCSS exports, corrected in both apps.
- Playwright 1.65.2 installed Chromium 159.0.8154.6 (revision 1255), headless
  shell, FFmpeg and Winldd into ignored `.local-tools/playwright/`.
- Initial full-Chromium/concurrent runs timed out during navigation. A later
  concurrent standard-headless run exposed the job filter's ambiguous exact
  label lookup and intermittent pending RSC navigation. Added explicit field
  IDs/labels, used standard headless Chromium and one worker per suite, then
  ran the two apps sequentially. No timeouts were increased or assertions
  skipped; the underlying concurrent browser/RSC issue was not established.
- Final Marketplace: **10 tests passed** (8 browser journeys + the mapping
  test repeated in desktop/mobile projects). Admin: **2 browser tests passed**.
  Includes navigation, browse/filter/empty/detail, disconnected workspaces,
  keyboard focus, 390px mobile overflow, recommendation null/zero/order/unknown
  handling and all preview states; Admin readiness 503/no-store/no cookie.
- Desktop/mobile Marketplace and Admin PNGs and recommendation PNGs captured
  under ignored app `test-results/` directories. Marketplace desktop/mobile,
  recommendation desktop and Admin mobile layouts visually reviewed.
- PowerShell initially disabled scripts. Verified process-scoped RemoteSigned
  plus the terminal helper, with no persistent policy change. Commands use
  npm.cmd/npx.cmd. No browser or database integration is inferred from builds.
- `git diff --check` and staged whitespace checks passed. Staged scope inspected:
  only Member 1 apps, theme, helper, ignore rules, trackers/setup and frontend CI;
  no secrets, generated builds, node_modules or other member changes staged.

## Publishing and resume

No push or PR yet. No merged frontend or live integration.

- Marketplace foundation milestone: `776e5ae`.
- Separate Admin foundation and frontend CI: the commit containing this entry,
  titled `feat(admin-web): add separate admin foundation and frontend CI`.
- Both commits use branch `feat/member1-marketplace-foundation`; neither is
  remotely available yet. `gh auth status` still reported not signed in after
  final checks. No push was attempted without authentication.
GitHub sign-in is manual: `gh auth login --web` in the user's terminal.

Resume: use the process-scoped script-policy step in the setup guide and
dot-source `scripts/member1-env.ps1`. Both apps are installed and checked.
Start dev servers with `npm.cmd run dev` from each app. Run suites sequentially
after production builds; stop existing servers on their ports first.
Push/open review PR only after authentication, then record its actual URL
and hosted CI results. Keep MOCKED statuses until real integration exists.
Next independent milestone: profile/application/offer/contract UI mocks and
memory-only email verification UI against reviewed contract.
