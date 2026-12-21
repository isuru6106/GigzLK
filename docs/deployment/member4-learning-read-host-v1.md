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
owned user objects or effective user-schema SECURITY DEFINER execution. It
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

## Explicit SELECT-only provisioning blocker — deferred by owner decision

The project owner selected documentation of this blocker, not a privilege bridge
in this PR. Keep a separately provisioned, non-owner Learning runtime LOGIN with
only USAGE on its reviewed schema and SELECT on:

- `learning_course`
- `learning_course_version`
- `learning_enrolment`

Do not grant INSERT, UPDATE (including column grants), DELETE, TRUNCATE, ownership,
DDL, grant options, role membership, cross-service access or unreviewed default ACLs.
Do not alter the existing nine-role local packet to obtain a passing read.

**PostgreSQL requires UPDATE privilege in addition to SELECT for direct FOR SHARE.**
Consequently the existing progress read cannot succeed under these SELECT-only
grants. The test demonstrates SQLSTATE42501, then HTTP503 DOMAIN_UNAVAILABLE,
unchanged enrolments and zero mutation/history writes. There is no owner fallback,
grant widening, lock removal or fake successful/empty progress response. This
expected denial is a passing security regression, NOT completed live progress E2E.
Published-course summary reads do not require those row locks, but still require
reviewed admission/current visibility and are not automatically activated.

Next PR decision: separately review narrowly scoped SECURITY DEFINER lock-only
functions with a dedicated non-login owner, fixed qualified object/search paths,
minimal owner privileges, explicit EXECUTE restrictions and effective-privilege/
revocation/locking tests. Runtime must retain no direct mutation privileges.
This PR adds **no SECURITY DEFINER functions, SQL bridge, migrations or grants**.
The future bootstrap audit must explicitly review any exception for those exact
functions; the current audit rejects effective SECURITY DEFINER execution.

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
- Resolve the SELECT-only row-lock provisioning decision independently before
  claiming an accepting catalogue-summary plus progress vertical.

## Observed verification and limits

- Complete Learning Node/PostgreSQL suite:93 passed,0 failed/skipped; includes
  owner-seeded synthetic authority fixtures for positive progress and a real
  restricted SELECT-only LOGIN for the expected42501/503 denial.
- Gateway suite:20 passed,0 failed/skipped; real disposable Nginx validates config
  and TLS, exact Learning GET forwarding, denied methods/paths, cookies and
  stripped forged authority. Its BFF upstream is explicitly synthetic.
- Learning build/typecheck/authored-source lint and `git diff --check`: passed.

All test containers are fixture-owned and removed. These tests do not establish
native Auth/Contract registration, BFF integration, production provisioning or
Learning live E2E acceptance. Crew dispatch, ML DOMAIN_ATTACHMENT_READY=False,
CHAT_REDACTION_RELAY_ENABLED=false, Marketplace metadata readiness and production
defaults are untouched. Owner policy may separately enable metadata on main;
this PR neither reads nor writes those readiness controls.
