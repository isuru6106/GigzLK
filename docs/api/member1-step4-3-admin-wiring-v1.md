# Member 1 Step 4.3 — Admin session availability and locked read shells

Baseline `origin/main` at `3d8bdab`, including merged #379/#380. Changes are
restricted to Admin frontend/testing and this handoff. No backend, SQL, gateway,
environment, accepting runtime, role registration or cutover change.

## Current contract boundary — login/logout remain blocked

Admin's `server/upstreams/runtime.ts` still has `domainAttachmentReady=false`
and `createServiceBff()` without accepting dependencies. Its catch-all explicitly
returns `404 NOT_FOUND` for Auth paths. There are **no** Admin login/logout,
session-cookie delivery, MFA or verified-role receivers mounted. Marketplace's
native `auth.check` projection is audience `marketplace`; Marketplace's browser
`AUTHENTICATED` DTO has no role, audience or MFA evidence. Neither can grant Admin
access or be relabelled as Admin custody.

Consequently `/login` is a truthful unavailable shell: no email/password input,
credential POST, logout request, fake session completion or cross-origin redirect.
Its disabled controls explain the missing receivers; closing the page is not
logout. No new Auth API alias or guessed accepting response schema is introduced.

The UI performs a **read-only availability check** at the existing same-origin
`GET /api/v1/auth/session` URL, using Step 4.1's `readSession` directly. Today this
is the catch-all's 404, mapped locally to unavailable, not an accepting Admin
session endpoint. It is not described as an HTTP 503 response. Actual
`503 AUTH_UNAVAILABLE`, known 401/403 codes, unknown/malformed/extra-field bodies,
redirects and transport failures all remain fail-closed. There is no server
change to convert the missing receiver into an invented accepting protocol.

## Implemented UI behaviour

- Shared bounded reader: same-origin cookies, no-store, redirect rejection,
  five-second deadline, 1024-byte strict JSON limit, no response credentials or
  identity fields in UI state. Admin does not reuse Marketplace's accepting
  browser coordinator, cookie setup, login payload proof or logout protocol.
- Admin-local, memory-only controller fences generations and aborts obsolete
  work. Navigation, page restoration, visibility and same-origin storage events
  recheck availability; no stored role or cached success grants permission.
- Fixed unauthenticated, expired, forbidden, unavailable, loading and
  role-unverified messages. A bare exact `200 AUTHENTICATED` maps only to
  **role-unverified**. Guessed `roles`, `audience` or `mfa` fields are rejected as
  unreviewed extras, not treated as accepting Admin evidence.
- Every existing panel/lookup remains locked in every currently valid state.
  The old synthetic success path that could render an arbitrary mocked dispute
  without Admin session evidence is removed. No privileged read dispatch or
  private record cache is supplied by the UI.
- `/services` inventories existing read contracts: assignment lookup,
  dispute summary and dispute history. Existing shared request/projection
  contracts are tested, including decimal revisions, private-field stripping,
  valid empty history, exact scope, audience mismatch and final disclosure loss.
  Those test fixtures do not install a runtime host or unlock the browser.
- Overview and dispute shells reuse existing routes. New moderation and audit
  shells explain that no accepted list/status APIs exist; "no records loaded"
  is never presented as a confirmed empty queue/history. No metrics or counts
  are fabricated. Error/loading boundaries render no raw exception or PII.
- Keyboard/skip-link, responsive navigation, semantic labels, disabled controls,
  `aria-busy` and fixed status regions retain the existing theme conventions.

## Required owner contracts before accepting integration

1. Separate current Admin Auth/session/MFA audience, cookie custody, CSRF/Origin,
   login and authoritative logout/uncertain-operation recovery protocol.
2. Versioned browser-safe current Admin permission/MFA/disclosure contract.
   Browser-provided role names or a bare session-success code are insufficient.
3. Accepting server-only Admin BFF authority/credentials with per-resource
   permission, independent protected current authority and final disclosure.
4. Explicit overview/moderation/audit DTOs and any separately reviewed mutation
   contracts. Existing generic read paths alone do not establish Admin authority.

Learning provisioning, live PayHere controls, approvals, AI attachment, Chat
relay switches and Steps 5–7 cutover remain unavailable. Nine-role defaults,
`DOMAIN_ATTACHMENT_READY=False`, `CHAT_REDACTION_RELAY_ENABLED=false` and all
production/protected gates remain untouched. No merge or deployment.

## Verification boundary

Node tests exercise shared parsers/BFF handlers and synthetic server authority
fixtures; browser tests exercise the real built Admin UI with explicit status
fixtures and actual default-denying routes. No live Admin Auth, MFA, DB, owner
grant, credential delivery or logout acceptance is established. Positive
server-fixture results do not authorize browser access. Command results follow
after verification.

## Local results

- Admin `npm run test:unit`: **10/10 passed** (six session/controller tests and
  four BFF/read-contract tests).
- Shared Marketplace `npm run test:bff`: **301/301 passed**. This broader suite
  was run from the same isolated worktree; no Marketplace source was modified.
- Full Admin Playwright suite: **22/22 passed** on desktop/mobile, including
  absent receivers, 401/403/503, session loss, stale responses, forged roles/MFA,
  fixed error hygiene, keyboard/skip-link, responsive layout and locked views.
- Admin `npm run typecheck`, `npm run lint`, `npm run build` and
  `git diff --check`: passed. No browser failure or focused rerun required.
- Temporary test screenshots/traces, reports and logs removed after recording
  results. Root tracked edits, untracked files, stashes and other worktrees
  preserved. Production/default runtime remains denying; no merge or deployment.
