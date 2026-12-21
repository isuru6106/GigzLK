# Marketplace authoritative job metadata v1

PR 2, based on main `0a3cea2` (merged #363/#364). This implements the project-owner-requested population scope using the unchanged `GIGZLK_JOB_FILTERS_V1` catalogue in `packages/bff/job-catalogues.ts`.

## Population and ownership

Marketplace uses its existing SQL migration runner, not Prisma. Migration `007_job_metadata.sql` adds nullable `metadata_version`, `category`, `location`, and `shift_type` to `marketplace_job`. C collation, complete-tuple constraints and the exact v1 IDs reject partial, unknown, differently cased or unversioned metadata. Four partial OPEN-job indexes support individual and combined selectors.

Values are explicit publisher declarations: category is the catalogue category, location is a Sri Lankan administrative district code, and shiftType is a scheduling label. Shift labels do not prove attendance timing or funding/readiness. No values are inferred from title, address, description, matching, or historical records.

The existing authenticated native receiver adds:

```text
POST /internal/v1/marketplace/jobs/{jobId}/metadata
Authorization: Bearer <server-held Marketplace access token>
Content-Type: application/json

{"expectedRevision":1,"category":"EVENTS","location":"LK-11","shiftType":"NIGHT"}
```

Current `PUBLISH_JOB` authorization is required, using the same Auth/current Publisher-profile boundary as job edits. The SQL mutation additionally binds the verified publisher account, OPEN state and exact revision; concurrent/stale/foreign-owner attempts cannot update the record. Success returns HTTP 200:

```json
{"jobId":"<UUID>","revision":2,"catalogueVersion":"GIGZLK_JOB_FILTERS_V1","category":"EVENTS","location":"LK-11","shiftType":"NIGHT"}
```

Malformed/unsupported body or values: 400 INVALID_REQUEST. Missing current write permission: existing 401/403/dependency classification. Missing/closed/foreign/stale record: concealed 409. Unavailable metadata persistence/catalogue: 503 JOB_FILTER_NOT_AVAILABLE. An uncertain response never authorizes an automatic retry with a new revision; inspect current owner state first.

Normal publication and draft publication keep their existing request/idempotency contracts and initially store NULL metadata. The explicit metadata command populates them afterward. Existing job edits preserve metadata. Metadata updates advance the job revision; they do not rewrite accepted-offer/contract history or emit a second job.published event. There is no automatic backfill or new BFF mutation/UI route in this scope. Member 1 can integrate the publisher editing flow separately through reviewed mutation custody/CSRF and wire contracts.

## Read semantics and readiness

Protected `GET /internal/v1/marketplace/jobs` and BFF `GET /api/v1/jobs?sort=id_asc&...` support category, location and shiftType individually or together. Each accepts exactly one case-sensitive v1 value. Selectors combine with AND, keyword/budget predicates, OPEN visibility and existing pagination. All six ordering modes and UUID tie-breaks remain unchanged. NULL/unclassified rows remain visible in unfiltered search but are excluded from active metadata filters. Unknown and repeated/unsupported selectors reject rather than broadening results.

Readiness requires BOTH the exact registered catalogue and owner-managed `marketplace_job_metadata_control` flags for every requested field. The reviewed runtime adapter accepts an explicit optional `jobCatalogue` registration; absent/unreviewed registration continues denying metadata paths. New migration flags all start false. The publisher/runtime does not enable them.

An independently authorized migration/operator must apply the migration, verify the population and role grants, and explicitly enable the desired field flags in the intended reviewed environment. Runtime needs SELECT on the control and metadata columns; the bounded metadata writer needs UPDATE only on metadata_version/category/location/shift_type and the already-used revision column. It receives no control UPDATE, DDL, ownership or grant authority. Existing deployment role allowlists must be reviewed explicitly; this PR changes no production configuration or role provisioning.

Disabled/unavailable/unregistered fields, missing schema or denied readiness lookup retain 503 JOB_FILTER_NOT_AVAILABLE. Combined queries fail if any requested field is unavailable. A final readiness recheck after search IO withholds results if an operator disabled a field during the query. This is a point-in-time disclosure check, not an immediate-revocation or snapshot-stable pagination guarantee.

Native and BFF response projections are unchanged: private publisher/grant fields never become browser response fields. PR #363's narrow domain-error mapping remains; genuine custody, session, current-grant and dependency failures remain fail-closed, including AUTH_UNAVAILABLE at the BFF. Anonymous browsing still accepts only q/after/limit and gains no metadata path or authenticated fallback.

## Verification scope

- Focused unit and actual PostgreSQL tests cover complete catalogue vocabularies, legacy NULL rows, empty/populated discovery, each selector and combinations, all six seek orderings, owner/revision conflicts, partial readiness, missing schema and readiness denial during a blocked SELECT.
- A direct restricted LOGIN populates/queries metadata while failing control UPDATE and DDL. This is disposable-role evidence, not production provisioning approval.
- BFF tests traverse the real native Marketplace HTTP/PostgreSQL query, retain the public projection and distinguish domain denial from authority denial.
- The existing real Auth/JWKS/session/replay + User/Marketplace integration now verifies metadata publication/search and a BFF 503 AUTH_UNAVAILABLE after actual persisted Auth-session revocation. Its independent domain/restore policy remains an explicitly labelled test policy; it is not live custody activation evidence.
- No production activation, Chat relay, ML DOMAIN_ATTACHMENT_READY, root checkout, stashes or other worktrees are changed.

Local verification on this branch: 87 Marketplace unit/PostgreSQL/HTTP tests, 9 runtime/migration tests, 10 real Auth/User/Marketplace integration tests and 290 BFF tests passed. Marketplace and frontend typechecks, established Member 2 lint, frontend lint, both builds and git diff --check passed. Hosted CI is separate evidence; no live environment or production activation was performed.
