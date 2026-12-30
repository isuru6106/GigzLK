# Member 1 Learning invocation / custody coordination v1

Status: implementation candidate for joint review; no activation approval.

## Original identity and durable receipt

`coordinateLearningInvocations` in
`apps/marketplace/server/auth/learning-invocation.ts` wraps the existing
`LearningReadOptions.authority`. It uses the existing `LearningReadTicket` and
`LearningReadEvidence` shapes unchanged, without adding a wire header or browser
selector. The local host applies this coordinator only to explicitly supplied
Learning bindings. Absent upstream/authority/restore providers remain denied.

`LocalBffCustody.reserveLearningInvocation` commits the original ticket before
calling the external issuer. The ticket binds invocation, registration/version,
caller and separate audiences, original login operation/admission, selection
generation/fence, authenticated context/epoch, native account/session, resource,
actions and deadlines. `associateLearningInvocation` persists the exact returned
delegation ID/version before any credential leaves the coordinator. Only
allowlisted non-secret fields enter receipts; access tokens remain in the
existing authenticated encrypted custody, not replay or reconciliation rows.

The new `learning-invocation.sql` requires explicit migration-owner application
and separately reviewed restricted-role provisioning. Nothing loads it at startup.
SELECT/INSERT and UPDATE of delegation columns only are needed; no DELETE, DDL,
owner inheritance or grant options. The existing local control lock serializes
receipt writes and caps retained invocation rows at its explicit `max_records`.
Exhaustion denies; no automatic expiry deletion releases unresolved evidence.

An identical or changed duplicate cannot re-issue. Issuer failure, timeout,
association failure or lost COMMIT acknowledgement retains the original receipt
and returns the existing sanitized recovery-pending result. A reserved receipt
does not prove issuer rollback. `learningInvocation(originalTicket)` is read-only
original-scope reconciliation under fresh custody/control; undefined means
association remains unresolved, never replacement permission. Local uncertain
issuance fencing is not automatically cleared by reading a row. No automatic
retry, replacement invocation or quarantine reset is provided. Reconciliation
after ticket/session expiry requires a separately approved historical-authority
path, which this PR does not invent.

## Custody and revocation

`LocalBffCustody.learningSelected` decrypts only the exact enabled operation with
matching binding, context/epoch, current confirmed cookie receipt, session and
deadline after row-lock acquisition. Logout installs a negative-only process-local
fence before its durable disable/delete transaction; failed logout stays denied
locally. This is supplementary denial, not a positive authority cache or
cross-process revocation distribution mechanism. Other processes must observe
durable disabling through custody reads and independently current local controls.

`createLocalAcceptingBffHost(...).learning.readCustody(evidence, signal)` is a
server-only receiving-host port. It requires the exact persisted delegation,
current independent disclosure authority, native Auth account/session validation,
and another durable custody check before returning the existing Learning bridge
custody shape. Only this trusted port returns the access token; it is not mounted
or exposed through BFF/browser JSON. Native authoritative `SESSION_INVALID`
rejections also install a negative local fence. Service-proof failures remain
unavailable and are never asserted to be session revocation.

Member 4 still owns verified receiving admission, one-time replay consumption,
resource/action permissions and independently protected local freshness/restore
authority. A BFF receipt is not a replay-consumption acknowledgement or grant.
Locked Learning callbacks retain synchronous current local checks and no network
IO. Member 2 owns native session/caller registration. Joint session-revocation
propagation, receiving replay attachment, protected-source provisioning and
multi-process/race verification remain required before activation.

## Evidence boundary and isolation

`learning-invocation.test.ts` is a labeled synthetic port model for ordering,
unknown-field rejection, immutable snapshots, pending receipts and local denial.
`local-host.integration.ts` uses real PostgreSQL with a separately authenticated
restricted BFF LOGIN and actual encrypted custody/receipts through BFF route
handling. Auth, Learning grant issuance and independent authority are explicit
fixtures; these tests do not establish joint native Auth/Learning acceptance.

Crew receiving-contract review is recorded in
`member2-marketplace-shift-crew-receiver-schema-v1.md`; joint approval and grants
remain pending. No Crew transport, metadata readiness, Admin/MFA, production
defaults, `DOMAIN_ATTACHMENT_READY=False`, `CHAT_REDACTION_RELAY_ENABLED=false`,
or `005_read_locks.sql` changes are included.

Local verification: 324 BFF tests, 41 restricted-LOGIN PostgreSQL host/integration
tests (including the actual Next startup smoke) and 28 UI contract tests passed.
Typecheck, lint, production build and `git diff --check` passed. The PostgreSQL
runner owned a fresh embedded PostgreSQL 17 cluster; no developer database was
used. Initial dependency-copy/startup-manifest failures were resolved with a
worktree-local locked dependency install and a successful complete rerun.
A subsequent full host run stalled roughly 60 seconds on its first Learning
read, returned unavailable and expired the shared fixture session before logout;
the unchanged isolated full rerun passed 41/41. No authority or timeout limits
were relaxed. This records local timing sensitivity rather than hiding that run.
Hosted CI evidence belongs to the published PR revision and is reported separately.
