# Learning PR 8: default-closed registered bridge ports

Base: `origin/main 2d1808c`, merged #426 (`4611568`). **Unmounted composition for
review; not live delegation, provisioning, runtime readiness or activation.**
Normal startup remains disconnected. No new migration, registration, receiving
endpoint, replay store, credential store or production flag is installed.

## Exports and boundaries

[registered-bridge-ports.ts](../../services/learning/src/registered-bridge-ports.ts)
exports:

- `createRegisteredLearningBridgePorts(env,options): LearningBridgePorts`.
- `createRegisteredLearningAdmission(env,options,settings): LearningReadAdmission`,
  composing those ports with the existing `createLearningDelegationBridge` and a
  fixed error-projection wrapper. This is the reviewed composition entry point;
  no runtime loader/module imports it.
- `RegisteredLearningOwner`, `RegisteredLearningBindings` and
  `RegisteredLearningOptions`: explicit mandatory owner and operator capabilities.

The Auth [#426 registry](../../services/auth/src/service-auth/learning-delegation-registration.ts)
adds `describeInvocation(opaqueProof)`. It rechecks the original per-instance
verified handle, current issuer/key/receiver approval, expiry and protected
registration before returning only `{invocation,registration}`. Invocation is
`{issuer,jti,issuedAt,expiresAt}`; registration is the existing eight-field BFF
registration shape. No raw JWT, public-key inventory, grant, credential or session
is disclosed. JSON copies, another registry instance and retired keys deny.

`awaitAuthorizationSettlement(originalOpaqueProof)` is an internal observation
of the underlying owner lookup promise, not a grant or result-disclosure API.
It returns no credential, outcome, registry fact or rollback claim. It remains
usable after the original caller's timeout/expiry solely to retain capacity until
the already-started work settles. The composition awaits it even when #426's
caller-facing authorization has already returned unavailable. An unknown handle
denies; observation failure latches the composition quarantined, never auto-reset.

The Learning module uses a structural owner interface instead of importing Auth
sources or starting Auth. Tests compose the actual built #426 class across the
package boundary; no duplicate signature validator, JWT extension, browser field
or new wire proof is introduced.

## Default denial and explicit test configuration

Missing options, any missing port, unreviewed/production profile, or an absent /
`False` `DOMAIN_ATTACHMENT_READY` value deny with 503 AUTH_UNAVAILABLE. The only
accepted opt-in value is exact `True`, together with existing
`LEARNING_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION` and test/development checks.
The new tests pass an isolated in-memory environment object; **no checked-in,
process-wide, ML or deployed flag is enabled**. Production remains denied even
if a caller supplies that fixture value.

A later observed False/missing value latches that composition denied; changing
the same object back to True does not rearm it. This is a supplementary local
negative fence, not an independent durable control. External revocation/restore
authority remains mandatory. Constructor success is not registration admission:
every proof still requires the actual current #426 records and key verification.

`options.registration` is the existing `LearningCallerRegistration`, with bounded
`preflightMs`, separate audiences and exact ID/version/callerScope/restore epoch.
The owner descriptor must equal that registration byte-for-byte by field; no
request header, role/profile fact, parsed JWT or caller-provided account can
substitute an accepting registration. The #426 issuer/receiver/grant-issuer model
and all of its state/version/key checks remain authoritative.

## Port composition sequence

| Port | Mandatory behavior / independent authority |
| --- | --- |
| `verifyServiceAssertion` | Check exact expected caller/subject/receiving audience, use #426 `verifyInvocation` and current descriptor, capture the opaque verified owner proof. Unknown/pending/revoked/expired issuer/receiver/key, retired kid, mismatch or asynchronous verifier deny before replay/custody. |
| `consumeInvocation` | Consume durable replay once through the explicit operator port, then parse/retain the original exact `LearningRetainedAssociation`. Verify jti, original registration, method/path/course/actions, binding caller/Auth audience and millisecond deadlines. Invoke #426 owner authorization for the native learner/session in that original ticket. No new delegation or replacement identity is issued. |
| `readCustody` | Require current owner grant **and** independent control/resource/disclosure authority before calling the server-only custody port. Validate exact enabled custody/context/epoch/binding/account/session/expiry; recheck after asynchronous work. Raw access token exists only in the transient server result, never in retained receipts or logs. |
| `readLocalControl` / `assertIndependentCurrent` | Use the mandatory Member 4 protected control provider, strict existing schema/current epoch, bounded freshness and independent check. No application snapshot, process-local positive cache or parsed record can self-attest restore safety. |
| `requireCurrent` | Check original captured association equality, opaque owner authorization, independently current control and Member 4 resource/action policy locally and synchronously. Recheck owner/control after policy. No network I/O or stale-positive fallback under Learning locks. |

The required bindings supply **already reviewed** durable replay/retained receipt,
encrypted custody, independent control and resource policy. This PR supplies no
accepting implementations, credentials, keys, broker or remote lookup defaults.
Member 4's resource authorization is not inferred from #426 owner approval or
native Auth session validity. Even direct use of the ports cannot obtain custody
without current resource/DISCLOSE checks. READ and READ_PROGRESS remain distinct.

All records are defensively copied/frozen. Per-jti entries hold separate opaque
owner handles and original associations; there is no shared mutable "current
request/grant" slot. Registry key rotation/retirement is rechecked during custody
and final disclosure, not only during initial signature validation.

## Errors and compatibility

| New composition result | Fixed projection |
| --- | --- |
| Verified coarse action/resource permission denial | 403 FORBIDDEN |
| Authorized missing/foreign/concealed resource | 404 NOT_FOUND; no replacement/creation permission |
| Independently verified native user-session invalidity from #426 owner authorization/current checks | 401 SESSION_INVALID |
| Invalid/unregistered service proof, wrong audience/scope/kid, unknown provider error or unclassified upstream 401, default/restore/capacity/deadline failure | 503 AUTH_UNAVAILABLE |

Only the trusted owner registry can supply the native session-invalid projection.
An arbitrary replay/custody provider's 401, even with an invalid-session-looking
body, remains unavailable. Error bodies never include provider/DB messages,
JWTs, access tokens, private keys or PII. Auth and Learning have independent Nest
packages, so trusted-owner errors are normalized to the exact local allowlist.

The existing bridge now preserves only fixed trusted 403 FORBIDDEN,
404 NOT_FOUND and 401 SESSION_INVALID callback outcomes; generic/unknown errors
remain 503. Its legacy malformed inbound proof remains 401 SERVICE_AUTH_INVALID,
explicitly a service error. The **new registered admission wrapper** projects
that service-proof failure to 503, never SESSION_INVALID. Existing bridge schema,
read-lock logic, lifetime units and replay ownership remain unchanged. Old bridge
regression tests verify its existing strict/async-denial behavior remains intact.

## Deadlines, replay and uncertainty

One captured monotonic preflight end applies to replay, owner authorization and
custody (1..3000ms); custody does not reset the horizon. Combined caller abort is
passed downstream. At most the configured bounded in-flight work is dispatched,
and capacity remains occupied until underlying ignored-abort work actually
settles. Late failures have rejection handlers and late results cannot disclose
credentials or authorize the invocation.

Original jti entries are bounded by `maxRetained` and retained for the composition
lifetime, including failures/uncertainty. No automatic eviction, successful lookup
reset or replacement invocation is added. A duplicate cannot consume replay twice
through that composition. Across restart/recomposition, the independently owned
durable replay/receipt provider must reject reconsumption of the original jti;
process memory is not replay persistence. Missing, denied, late or uncertain
receipt/custody/authorization leaves original recovery work unresolved. No blind
resend, new admission or credential replay is authorized here.

This module does not implement aggregate quotas, a historical recovery endpoint,
retention release, lease reset, durable failure reconciliation or independently
protected restore distribution. Missing accepting providers keep the path denied.
Operator review must allocate full end-to-end budgets and preserve unsettled
reservations/fences beyond caller timeout, not infer rollback from elapsed time.

## Verification and remaining ownership

- [New isolated port tests](../../services/learning/test/registered-bridge-ports.cjs)
  use labelled fake registration/replay/custody/control providers for ordering,
  schema, direct-port policy, flag withdrawal, timeout and sanitized error checks.
- [Cross-package integration](../../services/learning/test/integration/registered-bridge.cjs)
  uses the actual #426 registry, native Auth signature validator and generated
  ephemeral RSA keys with the existing Learning bridge. Durable replay, custody,
  session and restore policies remain explicit mocks; no live endpoint is contacted.
- Existing full Learning PostgreSQL/runtime/read-lock and native Auth/Learning
  integration regressions remain required. Their disposable local HTTP/SQL test
  hosts are fixtures, not deployed/live services or activation approval.
- CI includes the new integration after locked Auth/Learning builds. Learning's
  configured lint now includes the new source file. Auth metadata projection has
  a dedicated opaque-handle/current-key unit regression.

Before live attachment: Members 1/2/4 review actual issuer/receiver/grant-issuer
records, key custody/rotation and current registry; Member 1 provides original
durable invocation/confirmed encrypted custody; Member 2 verifies native session
and current revocation inputs; Member 4 provides durable replay, current resource
policy, protected restore/freshness and deployment provisioning. Complete joint
restricted-role, uncertainty, multi-process revocation and restore tests, then
obtain explicit environment activation approval. This PR is not that approval.

Unchanged: normal startup/module imports, live delegation endpoints, all SQL
migrations/plans (including 005_read_locks.sql), existing Auth/Contract grants,
DOMAIN_ATTACHMENT_READY=False, CHAT_REDACTION_RELAY_ENABLED=false, Crew receiver
mounting/default denial, throwing Crew AssignmentTransport.submit/lookup,
Admin/MFA, private configuration and all production defaults.

Local verification: 990 Auth unit tests (71 suites), 95 Auth HTTP tests (10 suites),
192 Learning unit/PostgreSQL/runtime/read-lock checks, 13 existing native
Auth/Learning integration checks and 7 new real-registry/mocked-provider composition
checks passed. The new 8 port-unit cases are included in the 192 total. Auth and
Learning builds/typechecks, full Auth and configured Learning lint, changed CJS
syntax, doc links and whitespace checks passed. Tests used owned disposable
PostgreSQL/local fixture hosts only, with ownership-checked teardown; no deployed
service or live provider calls. Hosted CI is reported on the published revision.
