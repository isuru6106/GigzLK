# Learning stored composition foundation v1

This is disconnected, default-closed code readiness, not live authority, provisioning,
activation approval or production rollback-resistance evidence. Normal `main.ts` and
`learning.module.ts` do not import this factory. No existing migration or privilege changes.

## Explicit reviewed composition

`src/stored-composition.ts` exports `createStoredLearningAdmission` and
`createStoredLearningReadPorts`. They reuse the registered bridge in
`src/registered-bridge-ports.ts` (#428), native registration ownership (#426),
existing delegation validation, durable replay ports and session/read authority.
No alternate JWT parser, browser identity or default accepting provider is added.

All of these must be explicitly supplied in a reviewed non-production host:

- `NODE_ENV=test|development`, `LEARNING_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION`.
- Exact in-memory `DOMAIN_ATTACHMENT_READY=True`,
  `LEARNING_COMPOSITION_STORAGE_ENABLED=true`,
  `LEARNING_COMPOSITION_STORAGE_PROFILE=LOCAL_REVIEWED_V1`.
- A branded capture from `openLearningCompositionStorage`, approved/current
  registration and activation records, enabled exact custody namespace/BFF epoch.
- The actual Member 2 `RegisteredLearningOwner`, independent synchronous
  `requireRegistrationCurrent(state)` checking current issuer/receiver/grant records,
  approved key IDs/versions and revocation, plus the Member 1 replay/custody providers.
- Authoritative bounded session lookup for `createStoredLearningReadPorts`.

These values are fixture-only in tests. Do not change the repository ML gate:
`DOMAIN_ATTACHMENT_READY = False`. Flag-off observation permanently denies that
factory instance. Re-enabling requires explicit new composition. A captured record
never substitutes for current registration/key/session/resource authorization.

## Separately provisioned protected storage

`src/composition-storage.ts` persists strict, canonical UTF-8 JSON generations,
SHA-256 addressed and exclusively created with file fsync. Metadata only: control,
registration references, approval/key inventory references, activation state,
custody namespace/epoch and operator audit references. No access tokens, private
keys, cookies, invocation payloads or PII belong in these records. Opaque identifiers
must be operator-generated references, never copied user/provider text.

Provision a canonical absolute private local directory outside application backups.
The host must supply **all** `LearningCompositionProtection` capabilities; there is
no default accepting implementation:

1. `requireStorageSecurity`: independently verified OS ACLs, ownership and trusted
   parent directory chain; reject remote/shared/unverified storage. POSIX modes and
   no-symlink/file-size checks supplement this, not replace Windows ACL review.
2. `syncDirectory`: real durable directory publication support for the host OS.
   Windows needs reviewed implementation; no production no-op fallback is supplied.
3. Independently protected durable atomic `compareAndSwap` head and operator-only
   `requirePublish`. Application runtime must not possess this writer capability.
4. Fresh synchronous local `readCurrent` / `requireCurrent` checks, no network or
   filesystem work in lock callbacks, separately recovered from application state.
   Missing/unverified/unavailable control must throw; `null` means independently
   verified never-initialized state only, not a read error or restored missing file.

The journal alone is not rollback-resistant: the independent checkpoint must never
roll back with application snapshots. Restoring both defeats this assumption and
is not supported. Storage/head providers require joint Member 1/2/4 provisioning,
revocation-propagation and backup/recovery approval before any live wiring.

Operator `publish(expectedHead, state)` requires exact CAS head, increasing-by-one
revision, previous digest and independent operator authorization. Records and
orphans are retained and count toward capacity; no automatic garbage collection,
identity replacement or retry occurs. Uncertain CAS quarantines that writer object.
Reopen with independently verified current head to reconcile the exact original
publication; never infer rollback from timeout. Revoked epoch cannot be reactivated.
Audit links are continuity metadata, not a complete archival audit verification.

Capture performs bounded-size filesystem reads outside locked authorization sections.
Runtime checks use the frozen generation only while a fresh independent local head
still matches. Any publication/revocation invalidates existing captures; explicitly
recompose, never silently update an in-flight operation. Immutable captured files
need not be reread under locks. Storage uses elapsed budgets (1–1000 ms), bounded
32 KiB records and 1–1024 generations. Synchronous filesystem calls cannot be
preempted by JavaScript: trusted bounded local storage is mandatory; network filesystems
are unsupported. Async owner/replay/custody waits retain #428's 1–3000 ms deadline
and retain capacity/uncertainty until underlying work settles.

## Errors and verification

Storage, registration, service-proof and arbitrary provider failures return fixed
`503 AUTH_UNAVAILABLE`. #428 alone projects trusted native `401 SESSION_INVALID`,
coarse `403 FORBIDDEN` and concealed `404 NOT_FOUND`; no raw exceptions escape.

From repository root:

```powershell
npm run build --prefix services/learning
node --test services/learning/test/composition-storage.cjs
npm run typecheck --prefix services/learning
npm run lint --prefix services/learning
# Full PostgreSQL suite requires an owned disposable LEARNING_TEST_DATABASE_URL.
npm test --prefix services/learning
npm run test:restore-fence --prefix services/learning
git diff --check
```

Tests use actual immutable-file persistence and restart, with synthetic issuer,
replay/custody and independent anchor providers. The anchor is a single-process
fixture; its directory-flush stub is explicitly not Windows power-loss or live
rollback-resistant storage evidence. No live services, owner permissions, startup,
Crew transport, Chat relay, ML activation or production defaults are changed.
