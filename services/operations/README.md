# GigZLK Operations

Owner: Member 3.

## Current status

Spring Boot foundation using Java 21, Spring Boot 4.1.3 and Maven 3.10.2
through Maven Wrapper.

Implemented and locally tested:

- Application startup and executable JAR packaging.
- Public GET liveness and readiness probes with minimal responses.
- Denial of all other requests.
- Stateless security with form login and HTTP Basic disabled.
- Seven passing tests, including six real HTTP tests.

Real authentication, scheduling, attendance, work completion, emergency
replacement, database persistence and cross-service integration are pending.

Payment and Notification remain NestJS/TypeScript.
Dispute implementation belongs to Member 4.

## Build and test

Run from services/operations with JDK 21 selected.

Windows:

```powershell
.\mvnw.cmd clean verify
```

Linux:

```bash
bash ./mvnw clean verify
```

## Run locally

After building:

```powershell
java -jar target/operations-0.0.1-SNAPSHOT.jar
```

Defaults:

- Address: 127.0.0.1
- Port: 3020
- Override with OPERATIONS_BIND_ADDRESS and OPERATIONS_PORT.

Health probes:

- GET /actuator/health/liveness
- GET /actuator/health/readiness

Readiness currently reports application readiness only. No database or
external dependency checks have been implemented.

All other requests are denied. Supplying a bearer credential does not
enable access. Real authentication requires a reviewed integration.

## Next milestones

- Reviewed assignment/contract and authorization interfaces.
- PostgreSQL persistence with versioned Flyway migrations.
- Scheduling and work-completion workflows.
- Attendance and emergency replacement.
- Durable idempotency and transactional outbox where required.
- Authorized Payment and Notification integration.

This foundation does not establish completed business functionality.