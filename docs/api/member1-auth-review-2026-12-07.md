# Member 1 review reply to Member 2 — 7 December 2026

Latest copyable follow-up to Member 2's proposed sequence:

Implementation `3a47200`, [review PR #275](https://github.com/isuru6106/GigzLK/pull/275)
(published as draft; proposal only).

> I have split pre-admission BFF identity from prepared admission and the returned
> attempt association. The candidate reserves BFF operation/recovery intent
> first, persists Auth namespace/epoch/original component before admission, and
> persists the returned attempt before separately authorised verification.
> Authorization and verificationClaim are transient and excluded from reference
> records. Uncertainty preserves the original operation with no replacement or
> reconsumption; unassociated recovery remains unresolved pending its interface.
> Historical disclosure and cancellation remain separately scoped. Transport,
> Date serialization, caller/context/payload proof, independent worker grants,
> delivery/custody/restore and retirement remain review gates. This models your
> proposed sequence; it is not joint approval or live enablement.

The historical reply below records the initial already-admitted-only candidate.

Publication update after posting: `isuru6106` merged PR #272 into the foundation
branch at `9ce0817`; PR #270 remains open against main. The reply below records
the review state at posting. This feature-branch merge does not approve the
remaining live Auth/security gates.

Member 2,

I inspected Auth at `8f23b642e10a094d0f68bb974fd62eb8917720ba`; the Auth subtree
matches the `595be1f` foundation baseline. Exact reviewed paths include:

- `services/auth/src/sessions/marketplace-login-contract.ts`
- `services/auth/src/sessions/marketplace-login-workflow.service.ts`
- `services/auth/src/sessions/marketplace-login-issuance.service.ts`
- `services/auth/src/sessions/marketplace-login-reference.service.ts`
- `services/auth/src/sessions/auth-admission-session.service.ts`
- `services/auth/src/sessions/auth-session-recovery.service.ts`
- `services/auth/src/sessions/marketplace-session-check.controller.ts`
- `services/auth/src/app.module.ts` and the related unit specs and API documents.

The source supports one-time verification/access-only issuance for an admitted
binding, metadata-only reference lookup, and atomic exact-attempt cancellation
with revocation of its associated session. AUTH_ATTEMPT_CANCELLED fences late
issuance; unavailable/uncertain results do not confirm that outcome. Historical
attempt status and current session validity stay separate. The workflow/reference
authorities default-deny and are not runtime-registered. Snapshotting a password
payload and spending a verification claim do not approve payload authorisation.

`POST /internal/v1/auth/session/check` **is** registered and independently
validates service and user proof/current state. Login and reference lookup/logout
HTTP routes are absent; allowlisted operation names are not runtime registration.
Some older implementation summaries are therefore stale, but their proposals
are not thereby accepted.

Proposed BFF mapping: explicit POST `/api/v1/auth/login` to the reviewed workflow;
GET `/api/v1/auth/session` to the registered private current-state check; POST
`/api/v1/auth/logout` to an approved reference cancellation interface **after**
confirmed local disabling/deletion/reconciliation intent. No refresh, mutation
replay, cookie delivery or cookie-clearing protocol is enabled by the candidate.

Please propose the concrete login/reference wire interfaces and non-secret
response schemas, accepting caller/context/payload authority and independently
scoped/revocable recovery-worker grants after user-credential deletion. We still
need pre-admission namespace/component and returned-attempt binding interfaces
so BFF operation reservation precedes Auth admission, without manufacturing an
attempt ID or creating Auth state during browser authority resolution. The
current candidate starts with an already-admitted original binding. We also
need joint review of browser bootstrap/reload/tab continuity, delayed-cookie
ordering, real encrypted custody/key/restore lifecycle, timeouts/retention and
reference recreation. Missing or INVALID lookup cannot authorise replacement;
re-login needs confirmed local fencing, authoritative terminal cancellation and
fresh credential entry. No backend registration/authority change is requested
without coordinating that boundary.

Foundation: https://github.com/isuru6106/GigzLK/pull/270 (open, hosted frontend CI
passed). BFF draft: https://github.com/isuru6106/GigzLK/pull/272 (stacked on
foundation; implementation commit `6ef0c8e`, default-denying). Its contract
matrix is `docs/api/marketplace-bff-login-slice-v1.md`; reference inventory is
`docs/api/marketplace-bff-session-reference-inventory-v1.md`. This inventory is
partial and **does not approve Auth session/reference retirement**.

Member 1 tests rerun: foundation clean installs/types/lint/build and 10 Marketplace
/2 Admin checks; BFF 25 synthetic state-model/in-process handler tests and
typecheck/lint/build. Final clean BFF install and all 12 Playwright executions
passed: 8 browser journeys, 2 mapping tests and 2 production-route HTTP checks.
Existing Auth/PostgreSQL suites
were inspected, not rerun. No real BFF persistence/concurrency, cryptography,
cookie-ordering or live Auth integration proof is claimed.
