# GigZLK Dispute service

Status: isolated scaffold, locally tested.
Owner: Member 4.
Tracking issue: https://github.com/isuru6106/GigzLK/issues/98

## Technology

- Java 21.
- Spring Boot 4.1.3.
- Spring Security.
- Maven 3.10.2 through Maven Wrapper.

Spring Boot starts and configures the HTTP service.
Spring Security currently denies every request except the two GET health probes.
Maven Wrapper provides the pinned build tool.

## Current scope

Implemented:

- Application startup.
- Minimal liveness and readiness probes.
- Denial of all other HTTP requests.
- Stateless security configuration without generated login credentials.
- Container build and non-root runtime.

Not implemented:

- Dispute cases, responses, decisions or persistence.
- Authentication and assignment-membership integration.
- Financial dispatch or Payment integration.
- Notification delivery.
- Evidence uploads.
- Browser, BFF or WebSocket integration.

Readiness indicates scaffold startup only. It does not establish readiness
to handle real disputes or contact dependent services.

## Local verification

From this directory, with JDK 21 selected:

```powershell
.\mvnw.cmd -B -ntp clean verify
```

On Linux:

```sh
./mvnw -B -ntp clean verify
```

The generated Wrapper uses a pinned ZIP distribution and checksum.
Linux environments need unzip to use that distribution consistently.

The HTTP security suite contains 20 tests covering health responses,
denied paths, denied methods and unsupported credentials.

## Run locally

```powershell
.\mvnw.cmd spring-boot:run
```

Default address: 127.0.0.1
Default port: 8080

GET endpoints:

- /actuator/health/liveness
- /actuator/health/readiness

Both return HTTP 200 with:

```json
{"status":"UP"}
```

All other requests are denied with HTTP 403.
This is temporary scaffold behavior, not the final authentication contract.

## Container

Build from the repository root:

```powershell
docker build -t gigzlk-dispute:scaffold ./services/dispute
```

The build runs clean verify, including the security tests.

Example local run using a randomly assigned loopback host port:

```powershell
docker run --rm --name gigzlk-dispute-local `
    --read-only `
    --tmpfs /tmp:rw,noexec,nosuid,size=128m `
    --cap-drop ALL `
    --security-opt no-new-privileges `
    -p "127.0.0.1::8080" `
    gigzlk-dispute:scaffold
```

In another terminal, inspect the assigned port:

```powershell
docker port gigzlk-dispute-local 8080/tcp
```

The container binds internally to 0.0.0.0:8080 and runs as UID/GID 10001.
The example publishes the service only on the host loopback interface.

## Security boundary

No authentication mechanism or business endpoints are enabled.

CSRF protection is disabled for this deny-all scaffold.
Review and configure CSRF protection before enabling cookie-authenticated
mutation endpoints.

Forwarded headers are not trusted.
Health details and internal error information are not exposed.

## Verification evidence

Local verification completed on 1 December 2026:

- Windows Maven build and 20 HTTP security tests passed.
- Linux container build and the same 20 tests passed.
- Container liveness and readiness returned minimal UP responses.
- The Dispute API path returned HTTP 403.
- Runtime identity was UID/GID 10001.
- Smoke checks passed with a read-only root filesystem.

Hosted Dispute CI and live deployment remain pending.

## Proposed contracts

- [Foundation](../../docs/architecture/dispute-foundation-v1.md)
- [API and lifecycle](../../docs/api/disputes-v1.md)
- [Data model](../../docs/architecture/dispute-data-model-v1.md)
- [Payment coordination](../../docs/api/dispute-payment-coordination-v1.md)
- [Events](../../docs/events/dispute-events-v1.md)

These documents contain proposed behavior and recorded review boundaries.
Their presence does not establish implemented integration.
