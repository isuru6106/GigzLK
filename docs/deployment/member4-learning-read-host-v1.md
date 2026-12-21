# Learning read-only host and local HTTPS ingress

Baseline: `a6b6a852c3cf41a26be13f71f019722f0a1ba8ac` after merged #364/#365.
This is a bounded Member 4 host foundation, not live Learning acceptance.
No source, session, caller/delegation or domain grants are registered here.

## Exact scope

Only these existing methods are admitted by this host and the optional HTTPS
gateway, with canonical lowercase UUID course IDs:

- GET `/api/v1/learning/courses/:courseId`
- GET `/api/v1/learning/courses/:courseId/progress`

There is no catalogue-list, lesson-body, badge, enrolment, acknowledgement,
assessment, media upload or other mutation permission. The generic existing
controller remains reusable; the read host denies all other mounted paths before
external admission or domain SQL. The gateway returns404 for nonallowlisted APIs.
Unknown query parameters are denied rather than interpreted as learner identity.

`services/learning/src/main.ts` exports `bootstrap(readPorts?)`. A trusted local
operator must explicitly supply the typed `LearningReadPorts` implementation;
ordinary `node dist/main.js` supplies none and remains default-denying. Selecting
`LEARNING_RUNTIME_PROFILE=REVIEWED_NON_PRODUCTION` alone installs no authority.
Production rejects reviewed composition. No module loader, key/env manifest,
accepting mock or browser-identity fallback is added.

The explicit bootstrap audits the pool identity before attachment: direct
non-owner LOGIN, no privileged role attributes/memberships, no schema CREATE,
owned user objects or unreviewed effective user-schema SECURITY DEFINER execution. It
requires SELECT on the three read tables and rejects effective DML, extra
user-table reads/sequence mutation privileges, observed grant options and default
ACL grants. It does not provision or repair roles. Deployment must independently
audit the complete grant inventory, database CONNECT isolation and controlled
provisioning/revocation.

## Authority and projection

The host reuses `createReviewedLearningComposition` and its invocation-local
opaque proofs. `authenticate` and `resolve` are pinned async preflight ports:
implementations must bound their own dependency IO. They must independently verify
the current caller/delegation/session and return a fresh frozen proof per request.
`resolve` supplies immutable `learnerId` and `callerScope`, never values from URL,
body or actor/role headers. This is an internal typed port, not a new Auth wire API.

`assertCurrent` and `requireRead` are synchronous, local, void-returning checks.
Promise/truthy results deny. Host implementations must not start remote or
fire-and-forget IO inside these callbacks. Bind the original caller/grant version,
session, exact course, learner, action, expiry and independent restore authority;
do not silently replace identity or cache mutable permission across waits.

Course reads require READ and DISCLOSE. Progress requires READ_PROGRESS and
DISCLOSE, reusing the existing checks after course/enrolment FOR SHARE waits.
Every check also verifies current PUBLISHED state; DRAFT and ARCHIVED deny.
A response interceptor performs fresh post-domain visibility/authority checks,
then strips lesson bodies/video URLs, thumbnail/storage metadata and learner IDs.
The returned course lesson array contains IDs only, for the existing BFF summary
count. Progress retains its self-reported evidence, not certification or watched
time. Local statement checks are not an atomic fence against external revocation
through physical commit/disclosure.

Storage is always `new ObjectStorage()` (denied). Mutation actions cannot pass
the read-only action allowlist even if the injected host policy would allow them.

## Scoped SELECT-only provisioning bridge (separate follow-up to #366)

Migration services/learning/migrations/005_read_locks.sql resolves PostgreSQL's
UPDATE prerequisite for the explicit read host without giving runtime mutation
privileges. Apply 001–004 first. No applied migration changes. This is explicit
administrative provisioning, not startup automation or activation.

In the isolated dedicated Learning database/schema, an administrator first creates
gigzlk_learning_read_runtime as a non-owner LOGIN with no memberships and
NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOREPLICATION/NOBYPASSRLS. Supply a generated
password privately through approved local tooling; no password is in this packet.
Revoke PUBLIC schema CREATE and unapproved default ACLs before provisioning.
Then run with the migration administrator connection (not runtime):

    psql $env:LEARNING_MIGRATION_DATABASE_URL -X -v ON_ERROR_STOP=1 -f services/learning/migrations/005_read_locks.sql

The existing schema must be the administrator's current_schema/search_path and
contain Learning tables; public is the normal isolated database deployment.
Migration requires role administration and table/schema ownership. It creates
gigzlk_learning_lock_owner as NOLOGIN/NOINHERIT, with no privileged attributes
or memberships. Unexpected existing owner identity causes transaction rollback;
do not reuse or delete it blindly. This is an apply-once migration, not an
idempotent role repair utility. Failure creates no partial grants/functions.

Owner privileges: schema USAGE, course SELECT(id)/UPDATE(id), enrolment
SELECT(course_id,learner_id)/UPDATE(course_id). PostgreSQL requires UPDATE for
FOR SHARE; only the non-login owner has those column privileges. No table
ownership, INSERT, DELETE or retained schema CREATE is granted to it. Temporary
schema CREATE for function ownership transfer is revoked in the same transaction.
Credentials and LOGIN provisioning remain separate.

Runtime: schema USAGE, SELECT on learning_course, learning_course_version and
learning_enrolment, and EXECUTE on exactly:

- learning_lock_course(uuid): locks the exact course row FOR SHARE, returns void.
- learning_lock_enrolment(uuid,uuid): locks the exact course/learner row FOR SHARE,
  returns void.

Both use fixed schema-qualified static SQL, strict UUIDs and search_path=pg_catalog;
PUBLIC EXECUTE is revoked. No SQL text, relation, lock mode or mutation is accepted.
Locks remain on the caller transaction until COMMIT/ROLLBACK. Runtime cannot
UPDATE/INSERT/DELETE, DDL, SET ROLE to the owner or directly escalate a lock.
Lock access is not domain authorization: the service binds learner/course/action.
The SELECT grants are service-level database access, not per-user RLS.

The read host uses functions then ordinary SELECT, retaining existing post-lock
READ_PROGRESS/DISCLOSE and final-disclosure checks. Mutation composition retains
its direct locks; no privileged fallback exists. Missing provisioning fails the
startup audit; later missing functions/privileges fail with generic503
DOMAIN_UNAVAILABLE. Startup admits only the exact reviewed function signatures,
bodies, owner identity/attributes, search_path and execution ACLs; other SECURITY
DEFINER execution remains denied. Re-run audits after administrative changes;
startup checks do not fence privileged DBA changes through time.

Shared nine-role defaults and runtime/production gates are untouched. Rollback:
disable/drain this read host first, then an administrator may revoke EXECUTE/drop
functions and review/remove owner grants/identity. Never remove locks or substitute
an owner pool to recover availability.

## Member 1 / Member 2 integration handoff

Member 1:

- Reuse `learning.course` / `learning.progress` in `packages/bff/owner-contracts.ts`
  and `packages/bff/browser.ts`. Their GET paths and DomainSummary stay unchanged;
  native lesson bodies and learner IDs are never browser fields.
- Supply a reviewed `business()` Learning upstream binding through the existing
  BFF host: bounded client, server-held scoped credentials, current custody/session
  and final disclosure. No direct browser JWT/role authority or anonymous fallback.
- `/services` already has the generic read form; no new page/UI is supplied here.
  Until grants and progress locking are resolved, report unavailable, not empty.

Member 2 with Member 4:

- Agree/register the Learning caller, issuer/key, audience, exact method/resource,
  delegated account/session and current READ/READ_PROGRESS/DISCLOSE permissions.
  Existing Marketplace/Operations session-check slots are not Learning grants.
- Agree publication/learner disclosure policy and local freshness/revocation/
  restore semantics; provide bounded preflight and synchronous current-policy
  ports. Existing membership lookup returns facts, not course action authority.
- Review/apply migration 005 and its restricted-role audit before deployment; the
  combined native fixture exercises the bridge, not accepting BFF custody.

## Observed verification and limits

- Full Learning Node/PostgreSQL suite: 98 passed, 0 failed/skipped.
- Build, typecheck, authored-source lint and git diff --check: passed.
- Real restricted LOGIN summary/progress success; direct locking and DML/DDL 42501
  denial; no-data exact-row locking; foreign learner/query denial; post-lock
  revocation with lock release; unpublished-course and final-disclosure denial.
- Drift tests reject missing EXECUTE, PUBLIC execution, modified bodies, extra
  SELECT/grant options and schema ownership. Assertions inventory the non-login
  owner's exact column grants.

Authority/admission fixtures are synthetic. Real PostgreSQL proves DB behavior,
not native Auth/Contract registration or complete live BFF E2E. The gateway is
unchanged; #366's 20/20 evidence is not a new run. Owned containers are removed.
Crew dispatch, ML DOMAIN_ATTACHMENT_READY=False, CHAT_REDACTION_RELAY_ENABLED=false,
Marketplace metadata readiness and production defaults remain unchanged.
