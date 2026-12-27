package com.northgate.acceptance.version;

import static com.northgate.acceptance.RawApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.RequestLines;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;

/** Addresses that are almost the ones of the API. Straight to the API: Nginx would answer some of them itself. */
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.RANDOM_PORT)
@ExtendWith(OutputCaptureExtension.class)
class ApiAddressAcceptanceTest {

    private static final List<String> NOT_THE_API = List.of("/api/v2/policies", "/api/v0/policies", "/api/vx/policies", "/api/v/policies",
            "/api/v11/policies", "/api/v1.0/policies", "/api/v1x/policies", "/api/V1/policies", "/api/1/policies", "/api/policies", "/api", "/policies",
            // The health check is open, but only at its own address.
            "/api/v2/health", "/api/v0/health", "/api/vx/health", "/api/v11/health", "/api/health", "/api/v2/health/liveness");
    private static final PostgreSQLContainer DATABASE = startDatabase();

    @LocalServerPort
    int port;

    private RawApi api;

    @SuppressWarnings("resource") // Testcontainers removes it when the JVM ends
    private static PostgreSQLContainer startDatabase() {
        PostgreSQLContainer database = Postgres.create();
        database.start();
        return database;
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", DATABASE::getJdbcUrl);
        registry.add("spring.datasource.username", DATABASE::getUsername);
        registry.add("spring.datasource.password", DATABASE::getPassword);
    }

    @BeforeEach
    void start() {
        api = new RawApi(port);
    }

    static Stream<Arguments> notTheApi() {
        return Stream.of("GET", "POST", "OPTIONS").flatMap(method -> NOT_THE_API.stream().map(path -> Arguments.of(method, path)));
    }

    /** With a valid token: without one every address gives 401. */
    @ParameterizedTest
    @MethodSource("notTheApi")
    void S36_AC4_an_address_without_a_supported_version_is_not_found(String method, String path, CapturedOutput output)
            throws InterruptedException {
        assertThat(asAgent("GET", "/api/v1/policies").statusCode()).as("the address with its version").isEqualTo(200);

        HttpResponse<String> response = asAgent(method, path);

        problem(response, 404, "NOT_FOUND");
        JsonNode line = RequestLines.onlyOne(output, response, () -> asAgent("GET", "/api/v1/policies"));
        assertThat(line.path("route").asString()).isEqualTo("unknown");
        assertThat(line.path("status").asInt()).isEqualTo(404);
        assertThat(line.path("errorCode").asString()).isEqualTo("NOT_FOUND");
    }

    /** The security compares addresses, so a mistake there could open one. */
    @ParameterizedTest
    @MethodSource("notTheApi")
    void S36_AC4_an_address_without_a_supported_version_is_never_open(String method, String path) {
        assertThat(api.get("/api/v1/health").statusCode()).as("the only open address").isEqualTo(200);

        HttpResponse<String> response = api.send(method, path, null);

        problem(response, 401, "UNAUTHENTICATED");
        assertThat(response.headers().allValues("WWW-Authenticate")).containsExactly("Bearer");
    }

    @Test
    void S36_AC5_a_health_check_leaves_no_line_and_another_request_does(CapturedOutput output) throws InterruptedException {
        List<HttpResponse<String>> checks = Stream.of("", "/liveness", "/readiness").map(part -> api.get("/api/v1/health" + part)).toList();

        // Its line, and the one of the request after it, are written later than a line of the checks would be.
        HttpResponse<String> other = asAgent("GET", "/api/v1/agent");
        JsonNode line = RequestLines.onlyOne(output, other, () -> asAgent("GET", "/api/v1/agent"));
        assertThat(line.path("route").asString()).isEqualTo("/api/v1/agent");
        for (HttpResponse<String> check : checks) {
            assertThat(check.statusCode()).isEqualTo(200);
            assertThat(RequestLines.withLevel(output, check, "INFO")).isEmpty();
            assertThat(RequestLines.withLevel(output, check, "WARN")).isEmpty();
        }
    }

    private HttpResponse<String> asAgent(String method, String path) {
        return api.send(method, path, null, "Authorization", Tokens.agentA());
    }
}
