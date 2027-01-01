# Member 1 own-profile BFF and Contract views v1

Implementation candidate from main `1e2a324`; no accepting-provider, grant,
production or activation approval. This extends #412 navigation, preserves #413
profile-metadata isolation and #419's coarse-denial/concealment distinction.

## Browser routes and DTOs

- `/profile`: own-profile read/create/update UI, Worker/Publisher kind selector.
- `/contracts`: read-only participant list/detail UI. No mutations, Crew/Learning
  triggers, funding/completion claims or inferred records from Offers/Applications.
- `GET/PUT /api/v1/me/profiles/:kind`, exact `WORKER` or `PUBLISHER`, no query.
  PUT is the existing User command `{expectedRevision,displayName,biography,state,
  discoverable}`. Revision zero requests creation; update revisions and text/state
  validation follow the merged User contract. Unknown/duplicate keys, bad UTF-8,
  oversized input and browser account selectors deny.
- `GET /api/v1/me/contracts?after=<opaque>&limit=20` (limit 1..100) and
  `GET /api/v1/me/contracts/:reference`. These are new BFF-only view contracts,
  not new owner endpoints or approval of participant access. Stable opaque handles
  are independently scoped by the required owner source, never raw native IDs or
  permission by possession. Empty/missing sources do not fabricate empty pages.

Own-profile output is exactly `{kind,displayName,biography,state,discoverable,
revision,updatedAt}`. Contract output is exactly `{reference,state:
"CONTRACT_ACCEPTED",revision,acceptedContractRevision}`; a list is
`{items,nextCursor}`. The UI does not display opaque handles, account/session IDs,
native Contract/assignment IDs, credentials, raw provider messages or terms.

## Required server host bindings (absent by default)

`AccountViewOptions` and `createAccountViews` are exported from
`apps/marketplace/server/upstreams/account-views.ts`. `LocalHostOptions.accountViews`
is optional and unset on normal startup. Existing Phase 3 configuration, restricted
roles, encrypted custody, verified native session and protected restore gates run
before the handler. No environment switch, provisioner or startup attachment is
added. `profileFacts` never authorizes either view.

The handler captures/fixes an original `AccountViewTicket`: invocation, account,
session, authenticated context/epoch, original login/admission binding, exact
selection, action and deadline. Independent authority must return the same ticket
with a current grant ID/version, revalidate synchronously after waits, check
persisted association (also for empty lists) and final disclosure. New action
names are server-port contracts for joint review, not registered owner grants.
Native session/custody is reselected before profile dispatch and final return.

The profile HTTP adapter calls only existing User
`GET/PUT /internal/v1/users/me/profiles/:kind`. Credentials must contain the exact
original server-held user access token; browser tokens/IDs are never forwarded.
Service assertions remain separate. Native account association is checked before
projection. Writes require exact same Origin, current CSRF and an independently
durable `MutationIntent` from `authority.begin` before dispatch. That owner must
retain original account/session/payload/revision/operation association and prevent
replacement across tabs/restarts/cleared browser storage. It is a required port,
not a new in-memory accepting store. Unknown/lost outcomes retain uncertainty;
success requires confirmed intent completion and final current checks. Profile
session-storage markers suppress UI retries only, contain no payload/credential,
and cannot authorize or reconcile work. Reads never clear uncertain mutations.

`contracts.read(permit,budget)` is a required read-only, server-only source port.
It must independently resolve stable browser handles/cursors to original native
records, invoke approved participant/source grants and existing exact-assignment
transport, and return exact native participant/assignment/Contract evidence.
The BFF independently checks participant account association before projection;
the current authority also checks persisted scope and disclosure. There is **no
native participant Contract list or approved browser participant registration**
in the merged owner contracts. Accordingly this PR supplies no default source,
no direct DB shortcut, no Operations grant reuse and no live Contract attachment.
M2 must provide/approve the authoritative list/handle source, participant/history
policy and receiver registration before a separately reviewed composition.

All operations have a five-second overall bound and finite shared in-flight
capacity retained until underlying work settles after timeout. Private source
ports must honor remaining budgets and bound their native payloads. Network waits
are never local locked authority callbacks. Missing/malformed/async current checks
deny; no positive authority cache or restored-data self-approval is supplied.

## Errors and evidence boundary

Fixed `400 INVALID_REQUEST`, trusted native user `401 SESSION_INVALID`, independent
coarse `403 FORBIDDEN`, concealed missing/foreign `404 NOT_FOUND`, profile
`409 CONFLICT`, and `503 AUTH_UNAVAILABLE` with recovery pending. Unknown upstream
401/403, proof/configuration faults and arbitrary exceptions remain 503; service
proof failure never becomes user invalidity. An unexpected foreign source row
withholds the whole response, never filters to authorized-empty. No error body
contains native diagnostics. A 404 is not proof a profile can be created without
independent owner permission; creation remains expected-revision zero plus grant.

Tests are synthetic: BFF authority/session/intent/Contract-source fixtures and
loopback User-shaped HTTP, plus intercepted browser responses. They establish
frontend/BFF handling, not native owner acceptance, restricted-role deployment or
live approval. Joint provisioning, issuer/action binding, durable writer receipt,
Contract participant source and independent freshness/restore acceptance remain
review requirements. No owner service, existing migration, Admin endpoint,
`005_read_locks.sql`, protected flag, Crew receiver/transport or normal Learning
bridge attachment is changed.

## Local verification

- 357 BFF tests passed, including 27 focused profile/Contract adapter cases.
- 28 existing UI contract tests and 62 desktop/mobile browser tests passed.
- Typecheck, lint, TypeScript/TSX syntax validation, production build and
  whitespace checks passed.
- One full BFF run returned an intermittent 503 in the synthetic loopback profile
  adapter case (356/357); the unchanged focused suite passed 27/27 and the
  unchanged full rerun passed 357/357. No authority, timeout or validation rule
  was relaxed. This is local fixture evidence, not live owner acceptance.
