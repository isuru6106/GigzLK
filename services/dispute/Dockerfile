FROM eclipse-temurin:21-jdk-jammy@sha256:d8f38a1b0dd10ea48bfdd161614157d29ef6154ca86371446dcd54cadcda8faf AS build

RUN apt-get update \
    && apt-get install -y --no-install-recommends unzip \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /workspace

COPY .mvn/ .mvn/
COPY mvnw pom.xml ./
RUN sed -i 's/\r$//' mvnw && chmod +x mvnw

COPY src/ src/
RUN ./mvnw -B -ntp clean verify

FROM eclipse-temurin:21-jre-jammy@sha256:a1f290685211bdddc1bae17d9de360807e6e2c21db84111d9420416786905e9c AS runtime

WORKDIR /app

COPY --from=build --chown=10001:10001 \
    /workspace/target/dispute-0.0.1-SNAPSHOT.jar /app/dispute.jar

ENV DISPUTE_BIND_ADDRESS=0.0.0.0
ENV DISPUTE_PORT=8080

USER 10001:10001

EXPOSE 8080

ENTRYPOINT ["java", "-jar", "/app/dispute.jar"]
