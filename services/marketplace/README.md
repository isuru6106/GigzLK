# Marketplace Job publication and Application submission

This first Member 2 slice implements two NestJS application providers backed
by PostgreSQL. Supply a pool for a marketplace-owned database via
`MarketplaceModule.withPool(pool)`. Apply the SQL migration to that database
before wiring the providers. The host owns the pool lifecycle.

- Job publication records the verified Marketplace account as publisher,
  validates title, description, and a positive proposed LKR budget in minor
  units, and persists the publication time. Pass a stable UUID request ID for
  retries. Reusing it for a different normalized payload returns conflict.
- Application submission derives the applicant from the verified Marketplace
  account. It requires an existing published job, rejects self-application,
  and persists one application per account and job. An identical retry returns
  the original application. A changed message returns conflict.

The caller must supply a principal derived from verified Auth claims through a
trusted adapter. The providers can also be mounted through the internal HTTP adapter below. Publisher and worker
profile eligibility, job drafts and closure, withdrawal, selection, Contract
creation, funding, and BFF integration are subsequent work. Job and Application
share a database in this slice to enforce the job relationship transactionally.
The service layout, limits, currency, and downstream payloads require team
review before public integration.

## Internal HTTP adapter

A Nest host can import `MarketplaceHttpModule.withOptions({ pool, issuer, keys,
writeAuthority })` to mount:

- `POST /internal/v1/marketplace/jobs` with `requestId`, `title`,
  `description`, and `budgetMinor` in the JSON body.
- `POST /internal/v1/marketplace/jobs/:jobId/applications` with `message`.

Both routes accept a single bearer token in the Auth Marketplace RS256
profile, derive account identity from the verified subject, and return 201
with the persisted record on success, including exact retries. Body-supplied
identities and unexpected fields are rejected. Responses carry
`Cache-Control: no-store`.

Use `new AuthJwksResolver(configuredUrl)` as the host's key resolver. It fetches
the configured Auth discovery URL, validates the bounded public RSA key set,
and coalesces refreshes. Known keys normally refresh after 60 seconds, may
survive a failed refresh for less than 300 seconds, and are never used past
that limit. An authoritative unknown-key result yields 401. Unavailable
discovery or refresh suppression without a usable key yields 503.
The write authority must enforce current account and
session eligibility and operation-specific permission. Token claims alone
do not grant write access. The test uses a local signing key and synthetic
write authority. A live write-authority adapter, route review, and BFF wiring are still
required before deployment.

## Verify

Use Node 24. Set `MARKETPLACE_TEST_DATABASE_URL` to an empty disposable
PostgreSQL database named `gigzlk_marketplace_test`. The integration test
creates the two marketplace tables and fixtures in that database.

```powershell
npm.cmd ci
npm.cmd test
```
