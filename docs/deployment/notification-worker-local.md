# Local Notification Delivery Worker

Status: local simulation only. No real email is sent.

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

    npm.cmd run start:notification:test

Stop with Ctrl+C. If Windows asks to terminate the batch job, answer Y.

Keep the worker stopped while running database integration tests.

## Behavior

- Claims one eligible notification at a time.
- Uses a 60-second claim and checks ownership before dispatch.
- Simulates delivery without sending email.
- Retries definite retryable failures, up to five total attempts.
- Does not automatically resend uncertain deliveries.
- Recovers expired sending claims as uncertain delivery.
- Checks cancellation immediately before dispatch.
- Deletes terminal payloads and expires uncertain payloads.
- Deletes terminal metadata after its seven-day retention period.
- Processes recovery and metadata cleanup in batches of up to 100 per cycle.

Cancellation is best effort once delivery begins.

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
