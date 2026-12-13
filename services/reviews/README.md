# Reviews service foundation — REV-01.F1

Spring Boot 4.1.3, Java 21, PostgreSQL 17, Flyway, JPA and Maven Wrapper
3.3.4/Maven 3.10.2 match the inspected Operations baseline (`f5b498c`). This
creates a separate service; no other member's service is changed.

## Available now

- Versioned Flyway schema and Hibernate validation. No automatic schema creation,
  Flyway clean or baseline-on-migrate.
- Technical `ReviewFoundationRecord` metadata: UUID, microsecond creation time
  and optimistic version. It is **not an authored, eligible or published review**.
- Structural domain validation, database constraints and stale-version protection.
- Internal metadata query with authorization before lookup and disclosure checks
  afterward, including absent results. A separate private submission transport now
  exists behind unavailable policy/admission gates; see the deferred contract below.
- Default-denying `ReviewAuthorization` and `ReviewEligibility` beans; no Auth or
  Contract client, credentials, registration or accepting runtime adapter.
- Only GET liveness/readiness probes are public. The exact private submission route
  reaches a default-denying policy controller (503); other business/actuator paths
  and untrusted bearer requests stay denied. No login, redirect,
  session, public review feed, reputation update or live moderation action is provided.

The original REV-01.F1 metadata milestone deliberately did not encode a rating scale, comment limits,
participant direction, one-review-per-assignment rule, visibility state or
moderation transition. None was confirmed by the inspected repository/team
decisions. The earlier suggested 1–5 scale remains a proposal.

The new [deferred private submission contract](../../docs/api/member3-deferred-transports-v1.md)
adds PostgreSQL persistence, immutable retry/accepted-terms bindings and a local
outbox. Rating/text bounds and eligibility must come from a reviewed policy adapter;
none is installed in runtime. No private submission becomes public or affects reputation.

## Policy decisions required before submission schema

| Decision | Required agreement / owner |
| --- | --- |
| Eligibility | Member 2 with Member 3: authoritative completion condition, cancelled/replaced/disputed assignment behavior, freshness and revocation. Acceptance alone is insufficient. |
| Reviewer/reviewee | Members 1/2/3: permitted directions, account/assignment/Contract binding, self/cross-assignment rules and durable authority evidence. |
| Rating and text | Members 1/3: allowed scale, precision, optional/required text, validation/length/language bounds. No canonical scale is approved; V2 persists policy-bounded private rating/text. |
| Duplicate/edit/removal | Members 1/2/3: uniqueness scope, idempotency/recovery, edit window, deletion/history and concurrent updates. UUID uniqueness here is only technical identity. |
| Visibility/moderation | Members 1/2/3: readers, publication timing, reciprocal visibility, moderator permissions, redaction and appeal/correction. No public/default visibility is assumed. |
| Reputation and sentiment | Members 1/3/4: reviewed formulas, provenance, correction/recompute and ML use. Member 4's offline heuristics are not moderation or reputation authority. |
| Live integration | Members 2/3/4: service/delegated identity, approved grants/audiences, eligibility/permission lookup contracts, registration and joint tests. Member 1 owns BFF/frontend delivery. |

The eligibility port's UUID arguments are context placeholders, not proof or an
accepted wire contract. Passing them cannot authorize a submission. Future
public review payloads and live moderation/HTTP activation still require reviewed contracts. V2/V3 isolated storage grants no such access.

## Configuration and startup

Use `.env.example` for configuration names, with private local credentials.
Spring does not automatically load `.env`; export the variables through your
local environment. No database/role/password is provisioned in shared Compose.
Coordinate a Reviews-owned database and migration privileges with Member 4.
Startup currently requires database access for Flyway and JPA validation.
Production migration/runtime role separation and deployment remain pending.

Required: `REVIEWS_DB_URL`, `REVIEWS_DB_USERNAME`, `REVIEWS_DB_PASSWORD`.
Optional: `REVIEWS_BIND_ADDRESS` (default `127.0.0.1`), `REVIEWS_PORT` (local
default `3021`, not a registered Gateway route). Set appropriate PostgreSQL
connection/socket timeouts for your environment; test timeout values are not SLOs.

```powershell
.\mvnw.cmd -B -ntp -DskipTests package
java -jar target/reviews-0.0.1-SNAPSHOT.jar
```

On Linux use `bash ./mvnw -B -ntp -DskipTests package`. This command only packages;
it is not test evidence. Configure the required environment before starting Java.

Probe paths:

- `/actuator/health/liveness`: minimal `{"status":"UP"}` while running.
- `/actuator/health/readiness`: includes database availability; minimal response,
  503 when unavailable after startup, with no database details exposed.

This stateless health-only service disables session-backed CSRF token handling
to avoid creating session cookies on denied writes. Every business verb remains
denied. Any future cookie-authenticated/browser write flow must review CSRF and
session protections before activation; this setting grants no business access.

## Reproducible isolated verification

Prerequisites: Java 21, Node 24, Maven Wrapper network/cache access and Docker.
No shared environment file is read. Run from this service directory:

```sh
node test/verify-foundation.cjs
```

The harness creates its own PostgreSQL 17 container/database with a random test
password and loopback port, runs full Maven verification/packaging, starts the
packaged JAR, checks readiness and business denial, pauses only its database to
check readiness 503/liveness 200, then verifies recovery. It stops its Java
process and removes only its new container/anonymous volumes. It never deletes
existing database volumes or rotates credentials. Test rows are technical
fixtures, not real reviews. Sanitized Maven logs go to the OS temporary directory.

`Reviews service CI` runs the same harness with read-only repository permissions
and no service secrets or deployment. Hosted results must be verified on the PR;
local execution does not prove hosted success, live integration or full REV-01
delivery. Current evidence lives in the primary
[Member 3 checklist](../../docs/project-management/member3-remaining-tasks.md).

Local verification on December 6, 2026 passed 17 tests (9 domain/denial, 4
persistence, 4 runtime), with zero failures/errors/skips, and Maven packaging.
The packaged health/denial/database-outage/recovery smoke passed. Inherited
datasource isolation, runner syntax, workflow YAML, documentation links and
tracked/new-file whitespace were checked. Hosted CI remains pending.

## Phase 2 reviewed non-production runtime boundary

See [the partial Member 3 composition and contract matrix](../../docs/deployment/member3-phase2-runtime-wiring-v1.md).
The default profile is disabled. Selecting a reviewed non-production profile
does not install missing action/resource authority or start a consumer/worker.
Production and unreviewed integration paths remain denied.

## Slice 4 consumer compatibility (partial, not activated)

See [candidate wire clients, exact model gaps and remaining grants](../../docs/deployment/member3-slice4-consumer-wiring-v1.md).
Merged #323 is a candidate transport, not cross-member ratification. Existing
runtime authority, dispatch and production gates remain denying. No replacement
handoff permission, financial authority or private Review disclosure is inferred.

## Remaining backend foundations (isolated)

Flyway V3 adds append-only private moderation evidence and separately authorized private summaries/listing. PUBLISHED is an isolated projection label, not public or ML permission. No canonical rating/uniqueness/publication policy was ratified; existing HTTP security and admission ports deny the new proposed read routes.

See [scope, proposed transports, policy gaps and evidence](../../docs/api/member3-remaining-backend-foundations-v1.md).
