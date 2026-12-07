# Member 1 Windows setup

Run commands in Windows PowerShell from `C:\Users\MSI\GigZLK`.

## Verified environment, 7 December 2026

- Windows NT 10.0.26300; PowerShell 5.1.26100.9818.
- VS Code installed; `openai.chatgpt` extension present. No extension install needed.
- Git for Windows 2.56.1.windows.2 and GitHub CLI 2.106.1 installed using winget;
  winget verified installer hashes. GitHub CLI initially not authenticated.
- Portable Node **24.23.0**, npm **11.21.3**, downloaded from nodejs.org.
  ZIP SHA256 matched published SHASUMS256.txt:
  `7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772`.
  `.local-tools/` is ignored. No system-wide Node or backend upgrades.
- Existing service workflows use Node 24 and independent npm lockfiles.
- No Docker, Java, Python, databases or brokers are needed for this milestone.

Node runs JavaScript and the Next.js server. npm installs each app's locked
dependencies. Next.js supplies React pages and the server-side BFF runtime;
TypeScript checks types. Tailwind and the shared CSS theme provide styling.
Playwright drives Chromium to test actual pages. Git records changes;
GitHub CLI publishes branches and review PRs after sign-in.

## Start locally

In each fresh terminal, load the tool paths and Windows CA trust for this session:

```powershell
Set-Location C:\Users\MSI\GigZLK
Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned -Force
. .\scripts\member1-env.ps1
Set-Location apps\marketplace
npm.cmd ci
npm.cmd run dev
```

Open http://127.0.0.1:3000. In a second terminal:

```powershell
Set-Location C:\Users\MSI\GigZLK
Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned -Force
. .\scripts\member1-env.ps1
Set-Location apps\admin
npm.cmd ci
npm.cmd run dev
```

Open http://127.0.0.1:3001. Stop a server with Ctrl+C. `ci` installs the
lockfile exactly; `dev` starts a local server. Each app installs independently;
there is no root npm workspace or root install. Dev servers bind loopback only.
The current shells have no cookies or authenticated service integration.
Both production domains remain planning assumptions.

## Checks (inside either app)

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build
npx.cmd playwright install chromium
npm.cmd test
```

Browser tests start the production build on the app's own port. Stop any
existing server on that port first. Run the apps' test suites sequentially;
each is configured with one worker. Initial concurrent/full-Chromium runs
timed out locally; final standard-headless suites passed without increased
timeouts. Screenshots are under ignored
`test-results/`; traces are retained on failure. CI repeats checks separately
for both applications. Hosted CI is not proven by the local workflow file.

`NODE_USE_SYSTEM_CA=1` lets Node validate this environment's trusted Windows
certificate chain. Do not use `strict-ssl=false` or disable TLS checks.
The environment script changes only the current terminal; no restart is needed
after dot-sourcing it. This computer initially disallowed PowerShell scripts;
`RemoteSigned` above applies only to this terminal, with no machine/user policy
change. On another machine, install Node 24.23.0 from
https://nodejs.org/dist/v24.23.0/ (verify SHASUMS256.txt) or extract its Windows
x64 ZIP into `.local-tools/`. Match the architecture of your own machine.

## Publishing

Git author identity is repository-local and supplied by the user.
Authenticate interactively, without pasting credentials into chat:

```powershell
gh auth login --web
gh auth status
```

See the Member 1 progress tracker for actual commits, checks and PR evidence.

## Boundaries

Discover uses invented sample jobs. Recommendations read the original ML
fixtures without modifying them; wire fields and UI mapping are separate.
Neither adapter falls back from a failed live request. Account areas and
Admin review are disconnected shells. `/api/v1/status` is a local Node BFF
readiness probe returning 503/no-store, with no session, proxy or credentials.
No Auth or business endpoints are implemented by this foundation.
The apps share only `packages/ui/theme.css`; reusable UI helpers are in
`apps/marketplace/components/`. No extra monorepo tool is required.

The current Next lint dependency `eslint-plugin-react@7.37.5` permits ESLint
through 9.x, while npm marks ESLint 9.39.1 unsupported. Keep the compatible
development-only pin for this foundation; revisit when the Next lint dependency
supports ESLint 10. Do not force an incompatible peer or upgrade backend tools.

## BFF candidate branch

BFF implementation `6ef0c8e` (PR #272, now merged into the foundation branch by
`isuru6106`, then merged to main through PR #270) adds Node routes POST `/api/v1/auth/login`,
GET `/api/v1/auth/session` and POST `/api/v1/auth/logout`. Production adapters
default-deny, so these return 503/no-store and issue no cookies. The sign-in
page stays disconnected. Unsupported methods return 405/no-store.

Optional server-only `MARKETPLACE_BFF_ORIGIN=http://127.0.0.1:3000` configures
the exact mutation Origin guard. It **does not enable** CSRF/bootstrap, context
authority, storage, private Auth transport or login. Do not add keys or user
credentials for this candidate. Admin has no new Auth routes.

`npm.cmd run test:bff` runs isolated synthetic orchestration/handler tests using
Node's TypeScript support and the `react-server` condition for `server-only`.
`npm.cmd test` runs those tests plus the existing Playwright suite and
production-route HTTP denial checks. None proves real durable transactions,
Auth integration or browser cookie ordering. See
[candidate matrix](../api/marketplace-bff-login-slice-v1.md) and
[reference inventory](../api/marketplace-bff-session-reference-inventory-v1.md).

The follow-up `feat/member1-bff-pre-admission` models Member 2's proposed ordering:
BFF intent, persisted Auth namespace/component, reservation/consumption, persisted
attempt association, then separately authorised verification. Admission and
verification secrets are transient server-only inputs. All production adapters
still deny; no new Auth transport or Date wire schema is supplied.

`feat/member1-admission-fence-recovery` adds an isolated known-admission recovery
mapping and an independent local-disable proof port. It does not install or
activate Auth's fence migration, mount a transport, provision worker grants or
add real BFF persistence. The same startup/check commands apply; browser Auth
routes remain unavailable. Review details are in
[the admission-fence review](../api/member1-admission-fence-review-v1.md).
