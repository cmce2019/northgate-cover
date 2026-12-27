package com.northgate.acceptance;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.NorthgateApplication;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Uses its own database, because it stops it. */
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.RANDOM_PORT)
@DirtiesContext
class HealthAcceptanceTest {

    private static final PostgreSQLContainer DATABASE = Postgres.createWithFixedPort();
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    @LocalServerPort
    int port;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.start();
        registry.add("spring.datasource.url", DATABASE::getJdbcUrl);
        registry.add("spring.datasource.username", DATABASE::getUsername);
        registry.add("spring.datasource.password", DATABASE::getPassword);
    }

    @AfterAll
    static void removeDatabase() {
        DATABASE.stop();
    }

    @Test
    void E01_AC2_health_is_up_as_json() throws Exception {
        HttpResponse<String> response = get("/api/v1/health");

        assertThat(response.statusCode()).isEqualTo(200);
        assertThat(contentType(response)).startsWith("application/json");
        assertThat(compact(response)).contains("\"status\":\"UP\"").doesNotContain("components", "details");
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/v1", "/api/v1/env", "/api/v1/beans", "/api/v1/info", "/actuator", "/actuator/health"})
    void E01_AC2_only_health_is_exposed(String path) throws Exception {
        assertThat(send(Tokens.asAgentA(request(path))).statusCode()).isEqualTo(404);
    }

    @Test
    void E01_AC3_health_is_down_within_5_seconds_without_database_and_recovers() throws Exception {
        var docker = DATABASE.getDockerClient();
        assertThat(get("/api/v1/health").statusCode()).isEqualTo(200);

        docker.stopContainerCmd(DATABASE.getContainerId()).exec();
        try {
            // The timeout of the request is the limit: a slower answer fails the test.
            HttpResponse<String> down = get("/api/v1/health");
            assertThat(down.statusCode()).isEqualTo(503);
            assertThat(contentType(down)).startsWith("application/json");
            assertThat(compact(down)).contains("\"status\":\"DOWN\"").doesNotContain("components", "details");
            assertThat(get("/api/v1/health/liveness").statusCode()).as("liveness ignores the database").isEqualTo(200);
        } finally {
            docker.startContainerCmd(DATABASE.getContainerId()).exec();
        }

        long limit = System.nanoTime() + Duration.ofSeconds(60).toNanos();
        HttpResponse<String> recovered = get("/api/v1/health");
        while (recovered.statusCode() != 200 && System.nanoTime() < limit) {
            Thread.sleep(500);
            recovered = get("/api/v1/health");
        }
        assertThat(recovered.statusCode()).isEqualTo(200);
        assertThat(compact(recovered)).contains("\"status\":\"UP\"");
    }

    private HttpResponse<String> get(String path) throws IOException, InterruptedException {
        return send(request(path));
    }

    private HttpRequest.Builder request(String path) {
        return HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).timeout(Duration.ofSeconds(5));
    }

    private static HttpResponse<String> send(HttpRequest.Builder request) throws IOException, InterruptedException {
        return HTTP.send(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private static String contentType(HttpResponse<String> response) {
        return response.headers().firstValue("Content-Type").orElse("");
    }

    private static String compact(HttpResponse<String> response) {
        return response.body().replaceAll("\\s", "");
    }
}
