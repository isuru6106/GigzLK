# Runtime and hosted CI inventory

Snapshot reviewed on 4 December 2026 at main commit `368004e`.
The linked results are the latest completed main runs observed during review.
Path filters mean that the runs cover different commits.

| Component | Runtime packaging and local entry point | Latest completed main CI |
| --- | --- | --- |
| Auth | Repository runtime image. The Auth Compose overlay adds separately selected service and migration profiles. CI builds and scans the runtime image and checks that it runs Node without npm. | [Passed at 101d7e2](https://github.com/isuru6106/GigzLK/actions/runs/47279548256) |
| Dispute | Repository runtime image. The separate persistence Compose file supplies a test database. CI builds, smoke-tests and scans the service image. | [Image job passed at 97d571f](https://github.com/isuru6106/GigzLK/actions/runs/47270302445) and [persistence passed at 97d571f](https://github.com/isuru6106/GigzLK/actions/runs/47270302458) |
| ML | Repository runtime image, enabled in the shared Compose ML profile. CI tests, builds, starts and scans it. The separate vector workflow checks an isolated synthetic database. | [ML passed at 1229757](https://github.com/isuru6106/GigzLK/actions/runs/47120208524) and [vector checks passed at 1229757](https://github.com/isuru6106/GigzLK/actions/runs/47120208679) |
| Shared dependencies | Shared Compose pulls PostgreSQL, Redis and Kafka images. Hosted CI checks profile rendering, loopback bindings, and database, cache and broker smoke behavior. | [Passed at 663808f](https://github.com/isuru6106/GigzLK/actions/runs/47073152103) |
| Gateway | Isolated Compose uses NGINX and mocked Auth with temporary development certificates. | [Boundary checks passed at cb51895](https://github.com/isuru6106/GigzLK/actions/runs/44485423889) |
| Operations | Maven build and tests. No repository Dockerfile. | [Passed at 368004e](https://github.com/isuru6106/GigzLK/actions/runs/47285175541) |
| Payment | Node build, tests, database and outbox checks, and a runtime dependency audit. No repository Dockerfile. | [Passed at 4e8aba0](https://github.com/isuru6106/GigzLK/actions/runs/45200052390) |
| Notification | Node build, tests, database checks, and a runtime dependency audit. No repository Dockerfile. | [Passed at 356cf8b](https://github.com/isuru6106/GigzLK/actions/runs/46414543978) |

See the [shared Compose file](../../infrastructure/docker/compose.yaml),
[Auth overlay](../../infrastructure/docker/compose.auth.yaml), and
[tracked workflows](../../.github/workflows) for the current definitions.
This repository has no tracked frontend package manifest or image; frontend
packaging needs evidence from its owner.

The newer [Auth PR scan for b7697db](https://github.com/isuru6106/GigzLK/actions/runs/47284425116/job/144877565832)
confirmed that the multer finding cleared. One high Node finding remains
because stable Prisma config 7.10.1 pins effect 3.20.0.
The scan reported 24 high and one critical OS findings.
[Prisma tracks the dependency update upstream](https://github.com/prisma/orm/issues/31125).

## Next verification

- [Auth startup smoke](https://github.com/isuru6106/GigzLK/pull/167) verified
  liveness and the readiness transition after migration. The recovery follow-up
  checks liveness and readiness while the same disposable PostgreSQL container
  is stopped and after it restarts. Gateway-to-Auth coverage remains separate.
- Agree packaging and smoke-test ownership for Operations, Payment,
  Notification and the frontend. Confirm the shared dependency image
  maintenance policy and any scan requirements.
- Collect live Gateway-to-Auth, cross-service startup, recovery and deployment
  evidence in the approved environment. The workflows above used host tests,
  isolated containers or mocked dependencies as listed.
