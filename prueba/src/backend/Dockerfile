# The digest decides what is downloaded. Docker Hub, because GitHub has no limit there (E30).
FROM docker.io/library/maven:3.9-eclipse-temurin-25@sha256:93b8a14ea2f412782e4e842651273b4d903e35cc496284f178fbbe2d67d00976 AS build
WORKDIR /app
COPY . .
# Tests run in verify.sh, not here: this folder has none.
RUN --mount=type=cache,target=/root/.m2 mvn -B -q package

FROM docker.io/library/eclipse-temurin:25-jre-alpine@sha256:69c2a26e9894016e274c880fa542956d005b3755f84db765145185e87405bd89
WORKDIR /app
COPY --from=build /app/bootstrap/target/app.jar app.jar
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=70", "-jar", "app.jar"]
