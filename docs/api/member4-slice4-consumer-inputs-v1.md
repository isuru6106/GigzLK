# Member 4 Slice 4: bounded membership inputs

13 December 2026. **Partial, review-only foundation; no runtime activation.**
Baseline `f8140afed5074f753b856a4ce0830caf475a3093` is #323's verified merge.
Its final head was `5c9348f9f2821a11738d6e74325c6b51299fe0cd`.

## Contract status and implemented scope

The merged [Member 2 HTTP specification](../contracts/reviewed-non-prod-cross-service-v1.md)
explicitly says candidate, not cross-member ratification. It still leaves consumer
registrations, delegation, owner adapters and disclosure fields pending. This
increment supplies explicit server-only preflight clients, **not accepting domain
authority providers**. Normal controllers, modules and bootstrap remain denied.

| Consumer / implementation | Exact receiver | Validated result / boundary |
| --- | --- | --- |
| Learning and Crew `src/consumer-clients.ts`, `createMembershipInputs` | POST `/internal/v1/auth/session/check`, JSON `{accessToken}` | ACTIVE marketplace session, exact account/session, PASSWORD method and sufficient session expiry. Auth is checked before and after membership I/O. The local read binding names this exact POST path, not a new Auth permission. |
| Learning and Crew same factory | GET `/internal/contracts/assignments/{UUID}/membership`, `X-Contract-Revision` | Separate `READ_ASSIGNMENT_MEMBERSHIP` audience/action/resource. Exact assignment/revision and **only** `fields.participantAccountIds`. UUIDs must be unique, belong to independently known worker/publisher parties and include the delegated account. |
| Dispute `DisputeMembershipInputs` | Same two receivers/methods/schemas | Same preflight sequence, native Java HTTP/RSA, immutable context and facts. All denied/unavailable/malformed responses yield unavailable, never a case grant. No Spring bean/proof registry is installed. |
| ML existing `ReviewedSources` | No available approved source/Auth assertion-verification endpoint | No guessed endpoint, peer database reads or ML membership client. Missing source/consent authority stays unavailable. New regression rejects authenticated/membership-shaped objects as source evidence. |

Membership results do not label which ID is worker/publisher. The trusted host must
already possess independent authoritative parties and immutable delegated session
context; request/event IDs are not sufficient. The clients validate that association
and return facts only. They do not resolve that missing source contract themselves.
An eligible boolean alone, recipient projection, role label or arbitrary account
cannot substitute for the supported participant projection.

No unrelated Learning action now fetches assignment membership. Existing course,
enrolment and assessment policies still apply, including START_ASSESSMENT after the
enrolment row lock. Crew membership is not eligibility, consent, capacity or an
assignment-creation grant. Crew assignment mutations and transports remain denied.
Dispute attempt/new-mutation/replay/disclosure/recipient/admin/MFA policies remain
separate; no membership/session result mints `ProofReference` or enables resolution,
Payment holds/releases or Notification dispatch. Network preflight must not be
called from locked mutation callbacks; reviewed local freshness/fencing and domain
policy bindings are prerequisites for those callbacks.

## Explicit host configuration

Learning requires `LEARNING_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION`; Crew requires
`CREW_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION`. Both additionally require an explicit
test/development NODE_ENV; actual process production rejects. Their typed settings
are `authOrigin`, `contractOrigin`, `issuer`, `subject`, `keyId`, `privateKey`
(RSA private KeyObject >=2048 bits), distinct `authAudience`/`contractAudience` and
`overallMs` (1..5000). No default issuer, key, endpoint, permission or environment
manifest is invented. Dispute's Settings use `profile`, `activeProfiles` containing
test/development, the same endpoint/identity/audience/budget fields and a Java RSA
PrivateKey. Existing `DISPUTE_RUNTIME_PROFILE` validation and deny-all HTTP security
are unchanged; constructing this explicit client does not attach it to Spring.

All clients require independent synchronous `assertCurrent` and `requireRead`
callbacks. Every read binding includes the original immutable account/session,
assignment/revision/parties, caller issuer/subject, receiving audience and exact
action/resource. The callbacks must check the captured registration/grant version,
delegation, permission and restore fence, not silently select a newer identity.
They supply no default accepting implementation. Checks occur after signing,
immediately before dispatch, after receipt and before returning facts. Budgets are checked again after synchronous authority callbacks, so their elapsed work cannot dispatch past the deadline. These local
statement checks do not atomically fence remote permission changes through commit.

Endpoints must be root HTTPS origins without credentials, path, query or fragment.
Native TLS certificate/hostname verification is retained; no insecure TLS option.
`allowLoopbackHttp=true` is an explicit disposable test option, only for localhost,
127.0.0.1 or ::1 in the reviewed non-production profile. It is not TLS evidence.
No redirects, retries or transport credential logging. Fresh RS256 assertions use
the existing typ/kid/iss/sub/aud/jti/iat/exp format and 30-second lifetime; no new
delegation/action claims are added to the accepted wire schema. Auth's receiver
authorizes the POST path, Contract's receiver resolves its separate action/resource
grant and consumes replay IDs durably. No process-local replay replacement.

One monotonic overall deadline covers signing and all three exchanges, with Auth
phase cap 3000ms and Contract cap 5000ms. Responses require JSON, no-store, identity
encoding, strict UTF-8, no duplicate keys/trailing content, exact fields and <=8192
bytes. Timeouts/mismatches never produce facts. Node distinguishes SESSION_INVALID
401 from service-auth failure (dependency unavailable); Contract denied/missing is
membership denied. Java conservatively collapses failures to unavailable. Neither
classification authorizes an operation. Binary data and credentials are not stored.
Node's strict JSON parser reuses pinned `jsonc-parser@3.3.1` already used by Member 2;
the mirrored files keep the separately built Learning/Crew Docker contexts isolated.
Java uses the existing Jackson dependency with strict parsing.

## Observed verification

All commands below ran only in the new isolated worktree. Disposable PostgreSQL
17 was initialized under its ignored `build/slice4-verification/postgres-data`,
loopback-only, with generated private credentials. No shared database was used.
Fixture files, PEMs, logs, virtualenv and generated clients are excluded from Git.

| Command / working directory | Result |
| --- | --- |
| `npm test` in `services/learning`, owned `LEARNING_TEST_DATABASE_URL` | 80 passed, 0 failed/skipped; includes 21 new client unit/HTTP-contract cases and existing real-PG START_ASSESSMENT lock-wait revocation/rollback. |
| `npm test` in `services/crew-dispatch`, owned `CREW_TEST_DATABASE_URL` | 70 passed, 0 failed/skipped; includes 21 new client unit/HTTP-contract cases and existing consent/capacity/idempotency/denied-assignment tests. |
| Each Node service: `npm run build`, `npm run typecheck`, `npm run lint` | Passed; build also runs as part of npm test. |
| `MEMBER4_SLICE4_FIXTURE=<private owned manifest> node --test services/learning/integration-checks/consumer-joint.cjs` | 9 passed (8 subcases plus parent), 0 failed/skipped. Actual merged Auth/Contract controllers, native RSA, Prisma/pg, real sessions/assignment rows and durable replay. |
| Dispute JDK21 `mvn test` | 129 unit/security/controller/HTTP-contract cases passed, including 15 new membership-client cases; 0 failures/errors/skips. |
| Dispute `mvn -Dtest=DisputeAuthorizationIT,DisputeRowLockAuthorizationIT,DisputeHttpTransportIT test` with owned restricted runtime/migrator roles | 20 passed (15+3+2), 0 failures/errors/skips. Other Dispute IT classes were not rerun for this increment. |
| Dispute `mvn package` | Passed, including the 129 unit/security/HTTP-contract cases above; executable JAR built. |
| ML `MEMBER4_RUNTIME_CHECK_CONFIG=<owned manifest> python -m pytest -q` | 664 passed, 24 skipped, 0 errors/failures. Includes 2 real-PG control/lock checks and the new source-denial regression. |
| ML Ruff `check --select E4,E7,E9,F,I,UP` and `format --check` on event_consumers, changed composition tests and runtime_checks | Passed, 8 files formatted. |
| ML mypy `--follow-imports=skip --ignore-missing-imports --check-untyped-defs app/event_consumers`; `pip check` | Passed, 6 source files; no broken requirements. Not whole-repository strict typing. |

The joint fixture supplies **synthetic** grants and owner membership projections.
It temporarily configures Auth's existing session-only service slots for independent
test issuers; those Marketplace/Operations configuration slots are **not** approved
Member 4 deployment registrations. It checks both Node consumers, denies changed
membership, rejects forged/expired/wrong-audience/replayed assertions, tests Auth's
session-only policy against login escalation, denies Contract completion lookup,
keeps DB controls false and withholds facts after session revocation during lookup.
It creates fresh fixture databases/schemas; direct seed access is test setup, never
consumer peer-table access. The Java HTTP tests use synthetic HTTP owner fixtures;
no real Member 2/Java cross-process acceptance or TLS deployment acceptance is claimed.
The joint fixture explicitly warms the real Auth HTTP/Prisma path with a separate
bounded setup request before exercising client deadlines. This is warmed functional
compatibility, not a cold-start SLA. A final cold attempt observed Learning's Auth
phase fail closed at its fixed 3000ms cap; measuring/handling cold initialization
remains a readiness gap. Neither that cap nor the 5000ms overall cap was increased.

Initial verification failures were corrected: Auth joint fixtures needed a fresh
database/public schema because Prisma does not use pg's search_path as an ORM schema;
the outbox assertion needed its actual `contract_event_control` name. Parallel Node
success tests exhausted an artificial 2000ms fixture budget; fixtures now use the
existing maximum 5000ms with runtime caps unchanged. ML's first generic pytest lacked
the required owned-PG manifest; the rerun includes it. Broad default Ruff selection
reported existing FURB162/C408 style findings; the documented scoped rules pass.
No authorization checks, denial assertions or runtime limits were relaxed.

## Hosted Learning follow-up

The first hosted Learning run exposed an existing concurrent-award race: the
achievement-targeted ON CONFLICT clause did not cover a competing `attempt_id`
unique-index check. Two valid requests could fail unavailable rather than recover
one badge. No consumer-client test failed in that hosted run.

Issuance now takes a transaction-scoped advisory lock for the exact learner and
assessment/version, after its original operation-identity lock. It rechecks
ISSUE_BADGE after that wait and after the enrolment row wait before insertion.
Existing constraints, immutable evidence, saved-operation replay, separate
disclosure and lost-COMMIT recovery remain unchanged; no migration edit.
The PostgreSQL regression holds that exact lock until both issuers demonstrably
wait. One case revokes ISSUE_BADGE while disclosure remains allowed and verifies
both requests roll back with zero badge/operation/audit rows; the other releases
both contenders and verifies one shared badge. This fixes the observed CI failure
without skipping its existing concurrency/recovery assertions.

## Outstanding acceptance, not implemented by this increment

1. Member 2 and each consuming owner: dedicated service registrations, exact issuer/
   subject/audiences/key custody, action/resource/delegation and field grants. Auth
   currently has no reviewed Dispute/Learning/Crew-specific session caller slots.
   This merge cannot turn the existing service slots into deployment approval.
2. Authoritative worker/publisher context, operation and disclosure policies,
   admin/MFA and local post-lock freshness/restore fencing. Membership supplies
   none of these. Do not introduce network waits under domain mutation locks.
3. Member 2 Job/Worker and Member 3 Review sources, authenticated retrieval and
   visibility/consent/withdrawal rules. No generic Auth verify endpoint or ML
   membership use case exists. PRIVATE_ML_APPROVED, HIDDEN/DELETED fences,
   DOMAIN_ATTACHMENT_READY=False, database enabled=false and normal start denial
   remain unchanged. No synthetic source fallback, model accuracy or pay estimate.
4. Real per-service joint negative/uncertain-outcome/TLS tests, provisioning, measured
   aggregate/cold-start budgets and independently protected restore authority. The 24 Kafka/
   pgvector/pinned-model checks skipped for missing owned Docker/model fixtures;
   Docker CLI and native pgvector are unavailable locally. They are not passing
   evidence or representative-data validation.

Payment/Notification adapters, all ordinary/production authority providers, database
outbox controls and event consumers remain default-denying. No production/shared
activation, migration edits, provisioning, dispatch or JNP readiness change.
