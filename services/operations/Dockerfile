FROM eclipse-temurin:21-jdk-jammy@sha256:d8f38a1b0dd10ea48bfdd161614157d29ef6154ca86371446dcd54cadcda8faf AS build
RUN apt-get update && apt-get install -y --no-install-recommends unzip && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
COPY .mvn/ .mvn/
COPY mvnw pom.xml ./
RUN sed -i 's/\r$//' mvnw && chmod +x mvnw
COPY src/main/ src/main/
COPY docker/Healthcheck.java docker/Healthcheck.java
RUN --mount=type=cache,target=/root/.m2 ./mvnw -B -ntp -Dmaven.test.skip=true package \
    && mkdir -p /tmp/health && javac -d /tmp/health docker/Healthcheck.java

FROM eclipse-temurin:21-jre-jammy@sha256:a1f290685211bdddc1bae17d9de360807e6e2c21db84111d9420416786905e9c AS runtime
WORKDIR /app
COPY --from=build --chown=10001:10001 /workspace/target/operations-0.0.1-SNAPSHOT.jar /app/operations.jar
COPY --from=build --chown=10001:10001 /tmp/health /app/health
ENV OPERATIONS_BIND_ADDRESS=0.0.0.0 OPERATIONS_PORT=3020
USER 10001:10001
EXPOSE 3020
HEALTHCHECK --interval=10s --timeout=6s --start-period=60s --retries=3 CMD ["java", "-cp", "/app/health", "Healthcheck"]
ENTRYPOINT ["java", "-jar", "/app/operations.jar"]
