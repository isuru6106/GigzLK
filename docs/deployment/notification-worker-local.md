# Local Notification Delivery Worker

Status: opt-in legacy simulation or separately isolated Mailpit SMTP delivery.
Normal application/worker gates remain disabled. No production activation.

## Prerequisites

- Node.js and installed Notification service dependencies.
- Local PostgreSQL with the Notification migrations applied.
- An ignored `services/notification/.env.test` containing:
  - DATABASE_URL targeting local `gigzlk_notification_test`.
  - NOTIFICATION_ENCRYPTION_KEY_ID.
  - NOTIFICATION_ENCRYPTION_KEY_BASE64: a random 32-byte key encoded as Base64.
- Notification records must be encrypted with the configured key and key ID.

Never commit or print secret values.

## Build and start

Run from `services/notification`:

    npm.cmd run build

    $env:NODE_ENV = 'development'
    $env:NOTIFICATION_WORKER_ENABLED = 'true'
    $env:NOTIFICATION_DELIVERY_ADAPTER = 'LOCAL_SIMULATION'

    npm.cmd run start:notification:test

Stop with Ctrl+C. If Windows asks to terminate the batch job, answer Y.

Keep the worker stopped while running database integration tests.

## Behavior

- Claims one eligible notification at a time.
- Uses a 60-second claim and checks ownership before dispatch.
- Simulates delivery without sending email.
- Retries definite retryable failures, up to five total attempts.
- Bounds each provider wait with a ten-second timer. Timeout, malformed result or
  late completion remains uncertain and never permits an automatic resend.
- Does not automatically resend uncertain deliveries.
- Recovers expired sending claims as uncertain delivery.
- Checks cancellation immediately before dispatch.
- Deletes terminal payloads and expires uncertain payloads.
- Deletes terminal metadata after its seven-day retention period.
- Processes recovery and metadata cleanup in batches of up to 100 per cycle.

Cancellation is best effort once delivery begins.

[Step 2.2 boundary evidence](../api/member3-notification-boundary-v1.md) records
the exact fixture tests, terminal failure/recovery semantics and remaining live
acceptance. `FAILED` is a local terminal state, not an approved Kafka DLQ;
`SENT` is SMTP acceptance, not proof of recipient delivery.

## Current limitations

- No real provider or live Auth integration.
- No authenticated notification HTTP routes.
- The local runner loads one encryption key; production key-ring
  configuration and rotation remain pending.
- Database integration tests use synthetic keys. Do not run the local
  worker alongside those tests.
## Standalone process smoke

After generating the Prisma client and building Notification, run from
`services/notification` with the background worker stopped:

```powershell
node --env-file=.env.test test/worker-process-smoke.cjs
```

The smoke requires the local `gigzlk_notification_test` database. It
creates a randomly named schema, applies migrations, and queues one
encrypted synthetic request with a temporary key. It forks the built
polling entry point and verifies simulated acceptance, one attempt,
status recovery by request ID, duplicate acceptance, and payload removal.

The process receives a stop message over IPC, which invokes its SIGTERM
handler on Windows and Unix. The smoke verifies a successful exit and
the worker's shutdown message. It removes only its generated schema and
restores the parent database URL after the run.

Verified on December 4, 2026. This exercises the standalone simulator.
Real email provider delivery and live authorization remain pending.

## CI process verification

Notification's existing service workflow runs `node test/worker-process-smoke.cjs`
after building and applying migrations to its job-local PostgreSQL test database.
The command has a 120-second bound and failures fail CI. The script creates a
unique schema, generates test-only encryption keys, launches the worker process,
checks simulated acceptance and duplicate recovery, payload removal and graceful
shutdown, then removes only its own schema. GitHub discards the job-local database
afterward. The normal API/worker flags remain disabled; this opt-in subprocess
uses the local delivery simulator and does not establish email delivery.

## Isolated Mailpit runner (reset and verification templates)

New command, after Prisma generation, migrations and build, from services/notification:

    npm.cmd run start:notification:mailpit

Environment is supplied explicitly; this command does not load a real .env file.
Keep normal API/worker deployments stopped/disabled and use only synthetic data.
Do not change shared application roles, keys or gates to exercise this runner.

| Configuration | Exact local requirement |
| --- | --- |
| NODE_ENV | development; production and test runner startup deny |
| CORE_SPINE_RUNTIME_PROFILE | REVIEWED_NON_PRODUCTION |
| NOTIFICATION_WORKER_ENABLED / EMAIL_DELIVERY_ENABLED | both explicitly true for this dedicated process only |
| NOTIFICATION_DELIVERY_ADAPTER / SMTP_ADAPTER | both MAILPIT_LOCAL |
| SMTP_HOST / SMTP_PORT | host127.0.0.1 /11025 OR private Compose mailpit /1025; no other pair |
| SMTP_TLS_MODE | LOCAL_PLAINTEXT, accepted only by the separate sink adapter |
| SMTP_USER / SMTP_PASS | absent/empty; normal SMTP still requires credentials |
| SMTP_FROM | synthetic .test or .invalid address; recipients restricted to the same synthetic suffixes |
| DATABASE_URL | gigzlk_notification_test, host127.0.0.1/localhost or private Compose postgres, separate restricted role |
| schema and options query parameters | schema=mailpit_<32 lowercase hex>; options must be exactly -c search_path=<same schema>; neither may be duplicated |
| NOTIFICATION_ENCRYPTION_KEY_ID / NOTIFICATION_ENCRYPTION_KEY_BASE64 | matching producer key ID and32-byte canonical Base64 key; provision privately, no defaults |

Mailpit UI is host127.0.0.1:18025; SMTP is host127.0.0.1:11025 or
mailpit:1025 on the existing private Compose network. The runner does not start
Mailpit, change its settings, enable relay or modify gateway routing. Never use
real recipient addresses/tokens: Mailpit stores inspectable content. The normal
SMTP adapter does not accept MAILPIT_LOCAL or LOCAL_PLAINTEXT and never falls back.
All reset/verification links still require HTTPS, even for this plaintext local
SMTP hop; http://localhost:18081 is not implicitly an approved email-link origin.

Provision a separate randomly named mailpit_ schema with a migration owner; apply
all Prisma migrations including20261218220000_password_reset_delivery. Use a
restricted runtime login, not that owner/superuser, with only the delivery tables
and schema operations it needs. Do not run migrations automatically in the worker.
Prisma schema and PostgreSQL search_path must agree so raw claim SQL cannot read
another schema. Do not run tests and this worker against the same schema.

Internal submission is separately gated by NOTIFICATION_INTERNAL_API_ENABLED,
NOTIFICATION_VERIFICATION_ORIGIN/PATH, optional NOTIFICATION_RESET_ORIGIN/PATH,
and separate NOTIFICATION_FINGERPRINT_KEY_ID/BASE64 plus encryption keys.
Omit both reset-policy variables until an exact HTTPS reset origin/path is approved.
The internal service-auth adapter still denies; selecting SMTP never authorizes
submission, lookup or cancellation. No live Auth-to-Notification wiring is installed.

[Reset DTO/status/recovery contract](../api/notification-password-reset-v1.md).
New reset read/cancel grants are explicitly READ_NOTIFICATION/CANCEL_NOTIFICATION;
verification-only grant names do not inherit broader access. Keep original issuance
and delivery IDs on uncertainty; a timeout or missing lookup never permits a new
reset token or blind resend. Local sink acceptance is not recipient delivery.

## Restricted local API and separate authorizer

[Local accepting bindings v1](member3-local-accepting-bindings-v1.md) extends #349
with explicit registry/replay composition and tests against the unchanged #352
API/worker grants. API cancellation records intent; worker recovery alone settles
status/claims. API opt-in does not enable delivery or start this worker.
