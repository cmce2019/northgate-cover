package com.northgate.acceptance.errors;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Asks the running API over HTTP. {@link ErrorProbe} has the endpoints that fail. */
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@ActiveProfiles(ErrorProbe.PROFILE)
@ExtendWith(OutputCaptureExtension.class)
class ErrorFormatAcceptanceTest {
    private static final String PROBE = "/api/v1/error-probe";
    private static final String CORRELATION = "X-Correlation-Id";
    private static final Set<String> FIELD_CODES =
            Set.of("REQUIRED", "TOO_LONG", "INVALID_FORMAT", "INVALID_VALUE", "OUT_OF_RANGE");

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final PostgreSQLContainer DATABASE = startDatabase();

    @Value("${local.server.port}")
    private int port;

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

    @ParameterizedTest
    @ValueSource(strings = {"{\"code\":", "not json", ""})
    void NFR2_AC3_a_body_that_cannot_be_read_is_malformed(String body) {
        problem(postJson("/bodies", body), 400, "MALFORMED_REQUEST");
    }

    // NFR2_AC4

    @Test
    void NFR2_AC4_an_unexpected_exception_tells_nothing_and_is_logged_once_with_its_cause(CapturedOutput output) {
        HttpResponse<String> response = get(PROBE + "/failures/unexpected");

        problem(response, 500, "INTERNAL_ERROR");
        assertThat(response.body()).doesNotContainIgnoringCase("outer-probe-text")
                .doesNotContainIgnoringCase("select")
                .doesNotContainIgnoringCase("secret_column")
                .doesNotContainIgnoringCase("Exception")
                .doesNotContain("com.northgate", "java.", "ErrorProbe");

        List<JsonNode> entries = errorEntries(output, correlationId(response));
        assertThat(entries).hasSize(1);
        assertThat(entries.getFirst().toString())
                .contains("outer-probe-text", "IllegalArgumentException", "select secret_column from policy");
    }

    @Test
    void NFR2_AC4_request_bodies_are_never_logged(CapturedOutput output) {
        String marker = "body-" + UUID.randomUUID();

        problem(postJson("/failures/unexpected-with-body", "{\"name\":\"" + marker + "\"}"), 500, "INTERNAL_ERROR");
        validationFailed(postJson("/bodies", "{\"code\":\"" + marker + "\",\"amount\":3}"));
        validationFailed(postJson("/bodies", "{\"code\":\"ABC\",\"amount\":3,\"colour\":\"" + marker + "\"}"));

        assertThat(output.getAll()).doesNotContain(marker);
    }

    // Helpers

    /** Checks everything that the contract requires of any error. */
    private static JsonNode problem(HttpResponse<String> response, int status, String code) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        assertThat(response.headers().firstValue("Content-Type").orElse("")).startsWith("application/problem+json");
        JsonNode problem = JSON.readTree(response.body());
        assertThat(problem.path("code").asString()).isEqualTo(code);
        assertThat(problem.path("type").asString()).isEqualTo("urn:northgate:error:" + code);
        assertThat(problem.path("status").isInt()).isTrue();
        assertThat(problem.path("status").asInt()).isEqualTo(status);
        assertThat(problem.path("title").asString()).isNotBlank();
        assertThat(problem.path("detail").asString()).isNotBlank();
        assertThat(problem.path("params").isObject()).as("params is an object").isTrue();
        assertThat(problem.path("correlationId").asString()).isEqualTo(correlationId(response));
        for (JsonNode error : problem.path("errors")) {
            assertThat(error.path("field").asString()).isNotBlank();
            assertThat(FIELD_CODES).contains(error.path("code").asString());
            assertThat(error.path("message").asString()).isNotBlank();
        }
        return problem;
    }

    private static JsonNode validationFailed(HttpResponse<String> response) {
        return problem(response, 400, "VALIDATION_FAILED");
    }

    private static String correlationId(HttpResponse<String> response) {
        List<String> values = response.headers().allValues(CORRELATION);
        assertThat(values).hasSize(1);
        assertThat(values.getFirst()).matches("[A-Za-z0-9-]{8,64}");
        return values.getFirst();
    }

    private static List<JsonNode> errorEntries(CapturedOutput output, String correlationId) {
        return output.getOut().lines()
                .filter(line -> line.startsWith("{") && line.contains(correlationId))
                .map(JSON::readTree)
                .filter(entry -> correlationId.equals(entry.path("correlationId").asString("")))
                .filter(entry -> "ERROR".equals(entry.at("/log/level").asString(entry.path("log.level").asString(""))))
                .toList();
    }

    private HttpResponse<String> get(String path) {
        return send(request(path).GET());
    }

    private HttpResponse<String> postJson(String path, String body, String... headers) {
        HttpRequest.Builder request = request(PROBE + path).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(body));
        return send(headers.length == 0 ? request : request.headers(headers));
    }

    private HttpRequest.Builder request(String path) {
        return Tokens.asAgentA(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)));
    }

    private static HttpResponse<String> send(HttpRequest.Builder request) {
        try {
            return HTTP.send(request.build(), HttpResponse.BodyHandlers.ofString());
        } catch (IOException e) {
            throw new AssertionError("The API did not answer", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError("Interrupted", e);
        }
    }
}
