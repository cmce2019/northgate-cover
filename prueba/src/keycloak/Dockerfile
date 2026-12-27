# Keycloak with the realm of the demo in it: Docker cannot mount files here, and a prepared server starts faster.
FROM quay.io/keycloak/keycloak:26.8.4@sha256:d6fa62cdbf02f731d58ecc23d26dc90d3696a7bd839d6452189ad19b454bb165 AS build
# The database is in memory, so there is nothing to keep or migrate, and there is no administrator.
ENV KC_DB=dev-mem \
    KC_HTTP_RELATIVE_PATH=/auth \
    KC_FEATURES_DISABLED=admin,admin-api,account,account-api,device-flow,ciba,par,impersonation,kerberos
RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:26.8.4@sha256:d6fa62cdbf02f731d58ecc23d26dc90d3696a7bd839d6452189ad19b454bb165
COPY --from=build /opt/keycloak/lib/quarkus/ /opt/keycloak/lib/quarkus/
COPY northgate-realm.json /opt/keycloak/data/import/
# Small heap, and a compiler that does not spend memory on a server with so few requests. kc.sh asks for G1 itself, so it
# is switched off before the serial collector is chosen: with both, Java does not start.
ENV KC_CACHE=local \
    KC_HTTP_ENABLED=true \
    KC_LOG_CONSOLE_OUTPUT=json \
    MALLOC_ARENA_MAX=2 \
    JAVA_OPTS_KC_HEAP="-Xms32m -Xmx128m" \
    JAVA_OPTS_APPEND="-XX:TieredStopAtLevel=1 -XX:-UseG1GC -XX:+UseSerialGC"
# The user of the base image, named here so that nobody has to look it up there.
USER 1000
ENTRYPOINT ["/opt/keycloak/bin/kc.sh", "start", "--optimized", "--import-realm"]
