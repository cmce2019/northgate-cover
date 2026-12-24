package com.northgate.acceptance.errors;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.NorthgateApplication;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.utility.DockerImageName;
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
    private static final GenericContainer<?> DATABASE = startDatabase();

    @Value("${local.server.port}")
    private int port;

    @SuppressWarnings("resource") // Testcontainers removes it when the JVM ends
    private static GenericContainer<?> startDatabase() {
        String image = Objects.requireNonNull(System.getProperty("postgres.image"), "postgres.image is not set");
        GenericContainer<?> database = new GenericContainer<>(DockerImageName.parse(image))
                .withEnv("POSTGRES_USER", "errors")
                .withEnv("POSTGRES_PASSWORD", "errors")
                .withEnv("POSTGRES_DB", "errors")
                .withExposedPorts(5432)
                .waitingFor(Wait.forLogMessage(".*database system is ready to accept connections.*\\s", 2));
        database.start();
        return database;
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> "jdbc:postgresql://" + DATABASE.getHost() + ":"
                + DATABASE.getMappedPort(5432) + "/errors");
        registry.add("spring.datasource.username", () -> "errors");
        registry.add("spring.datasource.password", () -> "errors");
    }

    // NFR2_AC1

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            rule      | 422 | INSURED_VALUE_OUT_OF_RANGE | The insured value must be between 10000.00 and 2000000.00.
            not-found | 404 | POLICY_NOT_FOUND           | There is no such policy.
            conflict  | 409 | QUOTE_ALREADY_ISSUED       | The quote has a policy.
            stale     | 412 | POLICY_CHANGED             | The policy has changed.
            """)
    void NFR2_AC1_a_violation_has_the_status_of_its_kind(String kind, int status, String code, String detail) {
        HttpResponse<String> response = get(PROBE + "/violations/" + kind);

        JsonNode problem = problem(response, status, code);
        assertThat(problem.path("detail").asString()).isEqualTo(detail);
    }

    @Test
    void NFR2_AC1_a_violation_with_params_and_a_field_returns_both() {
        JsonNode problem = problem(get(PROBE + "/violations/rule"), 422, "INSURED_VALUE_OUT_OF_RANGE");

        assertThat(problem.get("params"))
                .isEqualTo(JSON.readTree("{\"min\":\"10000.00\",\"max\":\"2000000.00\"}"));
        assertThat(fieldsAndCodes(problem)).containsExactly("insuredValue OUT_OF_RANGE");
    }

    @Test
    void NFR2_AC1_a_violation_without_params_or_field_has_empty_params_and_no_field_errors() {
        JsonNode problem = problem(get(PROBE + "/violations/conflict"), 409, "QUOTE_ALREADY_ISSUED");

        assertThat(problem.get("params")).isEqualTo(JSON.readTree("{}"));
        assertThat(problem.path("errors").size()).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {"optimistic-lock", "duplicate-key"})
    void NFR2_AC1_two_changes_at_once_are_a_conflict(String failure) {
        HttpResponse<String> response = get(PROBE + "/failures/" + failure);

        problem(response, 409, "CONCURRENT_CHANGE");
        assertThat(response.body()).doesNotContain("row 17", "policy_quote_id_key");
    }

    // NFR2_AC2

    @Test
    void NFR2_AC2_two_wrong_fields_give_two_entries_sorted_by_field() {
        JsonNode problem = validationFailed(postJson("/bodies", "{\"code\":\"\",\"amount\":9}"));

        assertThat(fieldsAndCodes(problem)).containsExactly("amount OUT_OF_RANGE", "code REQUIRED");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            {"amount":3}                                      | code REQUIRED
            {"code":"   ","amount":3}                         | code REQUIRED
            {"code":"ABC","amount":null}                      | amount REQUIRED
            {"code":"abcd","amount":3}                        | code TOO_LONG
            {"code":"abc","amount":3}                         | code INVALID_FORMAT
            {"code":"ABC","amount":0}                         | amount OUT_OF_RANGE
            {"code":"ABC","amount":6}                         | amount OUT_OF_RANGE
            {"code":"ABC","amount":3,"contact":"nobody"}      | contact INVALID_VALUE
            {"code":"ABC","amount":3,"reference":"UPPER"}     | reference INVALID_FORMAT
            {"code":"ABC","amount":3,"ratio":12}              | ratio INVALID_VALUE
            {"code":"ABC","amount":3,"date":"2027-02-30"}     | date INVALID_VALUE
            {"code":"ABC","amount":3,"colour":"BLUE"}         | colour INVALID_VALUE
            """)
    void NFR2_AC2_each_field_has_one_entry_with_the_first_code_in_the_order(String body, String expected) {
        JsonNode problem = validationFailed(postJson("/bodies", body));

        assertThat(fieldsAndCodes(problem)).containsExactly(expected);
    }

    @Test
    void NFR2_AC2_a_valid_body_is_accepted_at_its_limits() {
        assertThat(postJson("/bodies", "{\"code\":\"ABC\",\"amount\":1}").statusCode()).isEqualTo(200);
        assertThat(postJson("/bodies", "{\"code\":\"A\",\"amount\":5}").statusCode()).isEqualTo(200);
    }

    @Test
    void NFR2_AC2_wrong_query_parameters_are_all_reported() {
        JsonNode problem = validationFailed(get(PROBE + "/filters?page=11&from=2027-02-30&colour=BLUE"));

        assertThat(fieldsAndCodes(problem))
                .containsExactly("colour INVALID_VALUE", "from INVALID_VALUE", "page OUT_OF_RANGE");
    }

    @Test
    void NFR2_AC2_a_missing_query_parameter_is_required() {
        JsonNode problem = validationFailed(get(PROBE + "/filters?page=10"));

        assertThat(fieldsAndCodes(problem)).containsExactly("colour REQUIRED");
    }

    @Test
    void NFR2_AC2_an_id_in_the_path_that_is_not_a_uuid_names_the_parameter() {
        assertOnlyField(validationFailed(get(PROBE + "/items/not-a-uuid")), "itemId");
    }

    @Test
    void NFR2_AC2_an_idempotency_key_that_is_not_a_uuid_names_the_header() {
        HttpResponse<String> response = send(request(PROBE + "/keys").header("Idempotency-Key", "not-a-uuid")
                .POST(HttpRequest.BodyPublishers.noBody()));

        assertOnlyField(validationFailed(response), "Idempotency-Key");
    }

    @Test
    void NFR2_AC2_messages_are_english_whatever_the_browser_asks_for() {
        String body = "{\"code\":\"\",\"amount\":9}";
        JsonNode english = validationFailed(postJson("/bodies", body, "Accept-Language", "en"));
        JsonNode spanish = validationFailed(postJson("/bodies", body, "Accept-Language", "es-ES"));

        assertThat(spanish.get("errors")).isEqualTo(english.get("errors"));
        assertThat(spanish.path("detail").asString()).isEqualTo(english.path("detail").asString());
        assertThat(spanish.path("errors").toString()).doesNotContain("debe", "vacío", "nulo");
    }

    // NFR2_AC3

    @Test
    void NFR2_AC3_an_unknown_path_is_not_found() {
        problem(get("/api/v1/nothing"), 404, "NOT_FOUND");
    }

    @Test
    void NFR2_AC3_a_wrong_method_is_not_allowed() {
        problem(send(request("/api/v1/health").POST(HttpRequest.BodyPublishers.noBody())), 405, "METHOD_NOT_ALLOWED");
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"code\":", "not json", ""})
    void NFR2_AC3_a_body_that_cannot_be_read_is_malformed(String body) {
        problem(postJson("/bodies", body), 400, "MALFORMED_REQUEST");
    }

    @Test
    void NFR2_AC3_another_content_type_is_unsupported() {
        HttpResponse<String> response = send(request(PROBE + "/bodies").header("Content-Type", "text/plain")
                .POST(HttpRequest.BodyPublishers.ofString("code=ABC")));

        problem(response, 415, "UNSUPPORTED_MEDIA_TYPE");
    }

    @Test
    void NFR2_AC3_any_other_client_error_is_malformed_and_still_a_problem() {
        problem(send(request(PROBE + "/cached").header("Accept", "image/png").GET()), 400, "MALFORMED_REQUEST");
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
    void NFR2_AC4_another_integrity_failure_is_a_defect(CapturedOutput output) {
        HttpResponse<String> response = get(PROBE + "/failures/integrity");

        problem(response, 500, "INTERNAL_ERROR");
        assertThat(response.body()).doesNotContain("secret_column");
        assertThat(errorEntries(output, correlationId(response))).hasSize(1);
    }

    @Test
    void NFR2_AC4_request_bodies_are_never_logged(CapturedOutput output) {
        String marker = "body-" + UUID.randomUUID();

        problem(postJson("/failures/unexpected-with-body", "{\"name\":\"" + marker + "\"}"), 500, "INTERNAL_ERROR");
        validationFailed(postJson("/bodies", "{\"code\":\"" + marker + "\",\"amount\":3}"));
        validationFailed(postJson("/bodies", "{\"code\":\"ABC\",\"amount\":3,\"colour\":\"" + marker + "\"}"));

        assertThat(output.getAll()).doesNotContain(marker);
    }

    // NFR2_AC5

    @ParameterizedTest
    @ValueSource(strings = {"/api/v1/health", "/api/v1/nothing", PROBE + "/cached", PROBE + "/violations/stale",
            PROBE + "/failures/unexpected"})
    void NFR2_AC5_every_response_has_a_correlation_id_of_its_own(String path) {
        assertThat(correlationId(get(path))).isNotEqualTo(correlationId(get(path)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"Abcd-123", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"})
    void NFR2_AC5_a_correlation_id_with_the_right_form_is_kept(String sent) {
        HttpResponse<String> response = send(request("/api/v1/nothing").header(CORRELATION, sent).GET());

        assertThat(correlationId(response)).isEqualTo(sent);
        assertThat(problem(response, 404, "NOT_FOUND").path("correlationId").asString()).isEqualTo(sent);
    }

    @ParameterizedTest
    @ValueSource(strings = {"Abcd-12", "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0",
            "with_underscore", "with space inside", "<script>alert(1)</script>"})
    void NFR2_AC5_a_correlation_id_with_another_form_is_replaced(String sent) {
        HttpResponse<String> response = send(request("/api/v1/nothing").header(CORRELATION, sent).GET());

        assertThat(correlationId(response)).isNotEqualTo(sent);
        problem(response, 404, "NOT_FOUND");
    }

    @ParameterizedTest
    @ValueSource(strings = {"/api/v1/health", "/api/v1/nothing", PROBE + "/violations/rule",
            PROBE + "/failures/unexpected"})
    void NFR2_AC5_responses_are_not_stored_by_default(String path) {
        assertThat(get(path).headers().allValues("Cache-Control")).containsExactly("no-store");
    }

    @Test
    void NFR2_AC5_a_response_that_sets_its_own_cache_header_keeps_it() {
        assertThat(get(PROBE + "/cached").headers().allValues("Cache-Control")).containsExactly("max-age=300");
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

    private static void assertOnlyField(JsonNode problem, String field) {
        assertThat(problem.path("errors").size()).isEqualTo(1);
        assertThat(problem.path("errors").get(0).path("field").asString()).isEqualTo(field);
    }

    private static List<String> fieldsAndCodes(JsonNode problem) {
        return problem.path("errors").valueStream()
                .map(error -> error.path("field").asString() + " " + error.path("code").asString())
                .toList();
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
        return HttpRequest.newBuilder(URI.create("http://localhost:" + port + path));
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
