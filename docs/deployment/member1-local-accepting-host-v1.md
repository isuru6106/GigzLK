# Member 1 local accepting BFF host V1

References: #351 browser coordination; #352 restricted-role packet; #353 Chat;
#354 native Auth account receivers. Development composition only. No deployment,
production grant, signing credential, restore approval or automatic activation.

## Host installation

`installLocalAcceptingBffHost` is exported from
`apps/marketplace/server/auth/phase3-composition.ts` and implemented in
`apps/marketplace/server/auth/local-host.ts`. The server host must explicitly call
and await it once, before serving requests. All four conditions are necessary:

```text
NODE_ENV=development
MARKETPLACE_BFF_ORIGIN=https://localhost:18444
BFF_PHASE3_ENABLED=true
BFF_PHASE3_PROFILE=LOCAL_REVIEWED_V1
```

Flags alone do not construct any dependency. Disabled configuration installs
nothing; enabled but missing/incomplete bindings throw. Tests and production
cannot install this local accepting host. Normal runtime providers are unchanged.
Revoking the opt-in or protected control also denies previously created adapters.
The native `503 JOB_FILTER_NOT_AVAILABLE` catalogue boundary is unchanged.

The exact server-only injection contract is `LocalHostOptions` in
`apps/marketplace/server/auth/local-host-contract.ts`:

| Input | Required authority / implementation |
| --- | --- |
| `pool`, `schema`, `role` | Direct restricted LOGIN to `gigzlk_bff_local`, `bff_phase3`; no owner or SET ROLE connection |
| `restore`, `restoreAudience` | #354 `LocalRestoreControl`, independently pinned for BFF control audience; protected file/key/epoch/revision outside application restore |
| `custodyKeyId`, `custodyKey` | Operator-injected 32-byte AES key; copied at construction; no environment/browser key reader |
| `proofs` | Shared `createPhase3ProofIssuer`; shared canonical #350/#351 signed proof; independent current payload grants still required |
| `receivers` | #354 `createPhase3AuthPorts` native register, verifyEmail, requestReset, confirmReset, login and session methods |
| `admission` | Existing Auth namespace/reservation/consumption services behind independently verified service/caller admission; `requirePayload` must use real current `PayloadAuthorityService` admission, never a local signature-only check |
| `assertion` | Fresh registered service assertion producer; service audience remains distinct from Marketplace application audience |
| `requireReceiver` | Current reviewed receiver/role/delivery registration gate; missing reset/mail/verification binding denies |
| `ingress` | Independently verified trusted ingress evidence for reset admission; never browser-supplied identity/IP |
| `chatServiceId` | Exact independently registered #353 service identifier |
| `business` | Optional independently authorized existing BFF business factory; absent remains unavailable |
| `settlementMarginMs` | Explicit measured local margin (1–500 ms); not an approved deployment default |

No HTTP aliases, new Auth routes or grant provisioner are invented. Native Auth
still validates its own restricted runtime, proof registration/grants, restore
control, replay and account/session authority. Runtime must not provision grants.
Because exact proof grants contain the original operation and commitment, their
independent provisioning/registration must cover those exact values. Providing a
signing key alone does not make any operation authorized.

## Custody, receipts and boundaries

Apply `apps/marketplace/server/auth/local-custody.sql` as migration owner to the
fresh dedicated schema **after** the unchanged `postgres-preauth-context.sql`.
There is no application startup DDL. Both controls start disabled. Operator review
must authorize the exact shared restore epoch and bounded retained capacity before
enabling either local control. Old pre-auth-only permissions from #352 are
insufficient: the new runtime role needs the exact column privileges exported as
`localBffPrivileges` in `local-roles.ts`. The installer and every request verify
direct LOGIN, database/schema isolation, role attributes/membership, pool limits,
no DDL/ownership/grant option, and exact INSERT/UPDATE columns. No automatic grant
widening, credential fallback or cleanup is performed.

The new operation, receipt and CSRF tables are bounded together by `max_records`;
shared pre-auth retention remains bounded separately by `retained_limit`. Retained
rows are never automatically deleted. Pool max is 1–5 with acquisition/query caps
at most 2000 ms; transactions/statements are capped at 1500 ms and the remaining
protected permit minus margin. Native calls are bounded by 5000 ms and that same
remaining permit. These are implementation ceilings, not measured capacity approval.
An abandoned native continuation cannot activate custody or emit cookies later;
underlying uncertain work retains its original durable record/capacity.

Original BFF operation is persisted before payload replay admission, namespace,
reservation, consumption or password verification. Auth namespace/component is
persisted before reservation; returned attempt before verification. Only confirmed
access is encrypted with AES-256-GCM, binding associated data to original BFF/Auth
scope, restore epoch, key ID and fresh authenticated context. Credentials, claims,
assertions and plaintext cookie selectors are not stored in recovery records.
Prepared receipt stores SHA-256 digests of the exact opaque cookie pair. Lost
COMMIT acknowledgement never emits cookies or manufactures another login.

Login returns `202 SIGN_IN_COOKIE_PENDING` only after custody and receipt commits.
`gigzlk-session` is Secure/HttpOnly/Path=/, SameSite=Lax;
`__Host-gigzlk-recovery` is Secure/HttpOnly/Path=/, SameSite=Strict. Both use Expires
only, bounded by access/session expiry. `GET /api/v1/auth/session` confirms the
exact pair, checks native session authority, rechecks durable selection and returns
`200 AUTHENTICATED`. Bare Auth success is insufficient. Bootstrap is shared with
the existing pre-auth store; unconfirmed first cookie can be confirmed, valid
contexts are reused, pending operations quarantine instead of allocating anew.
Authenticated context exposes only an opaque CSRF token. Foreign Origin/invalid
CSRF deny without dispatch; authority/unavailable/uncertain outcomes stay 503.

Account responses map only #354's explicit statuses to existing browser DTOs;
reset request remains generic 202 and reset completion requires explicit submission.
The existing raw `#<token>` capture/removal and cross-tab Web Locks/generation
protocol are unchanged. Native final post-cleanup disclosure checks are preserved,
with additional BFF current-authority checks after native IO.

`host.chat.resolveCookie/current` provide #353-compatible confirmed session
resolution and repeat native current-session validation. Only `gigzlk-session`
qualifies; neither pre-auth nor recovery cookie is an authenticated Chat principal.
Chat grant authorization, assignment membership, origin/Redis/gateway setup remain
#353-owned and independently required; this host does not enable Socket.IO itself.

Logout durably disables the original selection, deletes ciphertext and marks the
receipt disabled. Independent cancellation/recovery-worker authority is deliberately
not synthesized: response stays `202 BFF_ACCESS_DISABLED_AUTH_REVOCATION_PENDING`,
never `LOGOUT_COMPLETE`. Historical/replacement recovery remains denied until its
own accepting bindings and authoritative reconciliation are reviewed.

## Verification and remaining acceptance

Run `node apps/marketplace/scripts/run-local-host-tests.mjs` for an owned disposable
PostgreSQL 17 Docker cluster. The runner does not accept an external database URL;
only it generates the harness nonce and ephemeral owner/runtime credentials. It
provisions fixture schema/roles as owner, then BFF runs through direct restricted
LOGIN. The suite exercises real SQL, encryption, strict role checks, HTTP handlers,
cookie receipts, signed #354 control parsing, lost COMMIT ACK and revocation.
Native Auth receiver/admission/ingress methods are **explicit doubles** in this
suite; it is not new joint native Auth/worker/HTTPS activation evidence. The control
fixture executes #354's unchanged parser with only the Nest error factory replaced.
Keys/passwords exist only in disposable fixture memory/files and are removed.

Separate existing Auth/BFF/TLS and browser regression results belong in the PR
evidence. Before local end-to-end activation, owners must supply/review actual
native receiver composition, exact payload grants, dedicated BFF custody role
provisioning, independent protected control/key custody, phase/capacity measurements
and simultaneous receiver/Chat negative tests. No normal startup hook can infer
these approvals from the flags. No production settings or catalogue gate changed.

Local verification on 2026-12-20: 253 BFF unit/contract tests; 16 new owned
PostgreSQL tests (15 child groups); 26 existing Auth/BFF/TLS integration tests;
29 admission-UI tests; 13 UI contracts; 88 desktop/mobile browser tests. Typecheck,
lint and Marketplace production build passed. The existing TLS suite initially
failed certificate-chain checks over this host's loopback path; its supported
`--local-socket` transport passed all 26 with strict CA/hostname verification
unchanged. This is not gateway/network activation evidence. The new PostgreSQL
runner is included in the existing durable-cancellation hosted CI job.
